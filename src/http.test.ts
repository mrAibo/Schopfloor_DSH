import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HttpHeaders, HttpReq, HttpRes, PluginCtx } from './dsh.js'
import {
  checkRequestTrust, createAddRequirementHandler, createBlindAcceptHandler, createCancelRequirementHandler,
  createConfirmDoneHandler, createEventsHandler, createInitHandler, createStateHandler, createStopAcceptHandler, parseAuthority, registerHttp,
} from './http.js'
import type { TaskRunner } from './orchestrator.js'
import { RequirementGuardian } from './service.js'

type Handler = (req: HttpReq, res: HttpRes) => void | Promise<void>
const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

async function call(
  handler: Handler, url: string, method = 'GET', headers: HttpHeaders = { host: 'localhost' }, payload?: unknown,
) {
  let body = ''
  const res: HttpRes = {
    statusCode: 0,
    setHeader() {},
    end(chunk) { body = chunk ?? '' },
  }
  const hasContentType = Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')
  const requestHeaders = payload !== undefined && !hasContentType
    ? { ...headers, 'content-type': 'application/json' }
    : headers
  const req = new EventEmitter()
  Object.assign(req, { url, method, headers: requestHeaders })
  const pending = handler(req as unknown as HttpReq, res)
  if (payload !== undefined) {
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload)
    req.emit('data', Buffer.from(text))
    req.emit('end')
  }
  await pending
  return { status: res.statusCode, body: JSON.parse(body) }
}

test('state endpoint binds state to the requested session and does not fall back to another project', async () => {
  const guardian = new RequirementGuardian()
  const firstRoot = await mkdtemp(join(tmpdir(), 'guardian-http-'))
  await guardian.init(firstRoot, '1. First')
  guardian.rememberSession('sess-1', firstRoot)

  const secondRoot = await mkdtemp(join(tmpdir(), 'guardian-http-'))
  await guardian.init(secondRoot, '1. Second')
  const handler = createStateHandler(guardian)

  const legacy = await call(handler, '/guardian/api/state')
  assert.equal(legacy.body.value.root, secondRoot)
  assert.equal(legacy.body.value.state.requirements[0].text, 'Second')

  const known = await call(handler, '/guardian/api/state?session=sess-1')
  assert.equal(known.status, 200)
  assert.equal(known.body.ok, true)
  assert.equal(known.body.value.root, firstRoot)
  assert.equal(known.body.value.state.requirements[0].text, 'First')

  const unknown = await call(handler, '/guardian/api/state?session=unknown')
  assert.equal(unknown.status, 200)
  assert.equal(unknown.body.ok, true)
  assert.equal(unknown.body.value.root, null)
  assert.equal(unknown.body.value.state, null)

  const empty = await call(handler, '/guardian/api/state?session=')
  assert.equal(empty.body.value.root, null)
  assert.equal(empty.body.value.state, null)
})

test('state endpoint rejects non-GET methods', async () => {
  const handler = createStateHandler(new RequirementGuardian())
  const response = await call(handler, '/guardian/api/state', 'POST')
  assert.equal(response.status, 405)
  assert.equal(response.body.ok, false)
  assert.equal(response.body.error.code, 'method-error')
})

test('state endpoint resolves a session through the DSH resolver and does not fall back to lastRoot', async () => {
  const guardian = new RequirementGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-http-'))
  await guardian.init(root, '1. Restored')
  const otherRoot = await mkdtemp(join(tmpdir(), 'guardian-http-'))
  await guardian.init(otherRoot, '1. Other')
  const asked: string[] = []
  const handler = createStateHandler(guardian, async (sessionId) => {
    asked.push(sessionId)
    return sessionId === 'restored' ? root : undefined
  })

  const restored = await call(handler, '/guardian/api/state?session=restored')
  assert.equal(restored.status, 200)
  assert.equal(restored.body.value.root, root)
  assert.equal(restored.body.value.state.requirements[0].text, 'Restored')
  assert.deepEqual(asked, ['restored'])
  assert.equal(guardian.rootForSession('restored'), undefined)
})

test('state endpoint falls back to the learned mapping when DSH cannot resolve a session', async () => {
  const guardian = new RequirementGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-http-'))
  await guardian.init(root, '1. Learned')
  guardian.rememberSession('learned', root)
  const handler = createStateHandler(guardian, () => undefined)

  const learned = await call(handler, '/guardian/api/state?session=learned')
  assert.equal(learned.status, 200)
  assert.equal(learned.body.value.root, root)
  assert.equal(learned.body.value.state.requirements[0].text, 'Learned')
})

test('state endpoint prefers the live DSH working directory over a stale learned mapping', async () => {
  const guardian = new RequirementGuardian()
  const oldRoot = await mkdtemp(join(tmpdir(), 'guardian-http-'))
  await guardian.init(oldRoot, '1. Old')
  const newRoot = await mkdtemp(join(tmpdir(), 'guardian-http-'))
  await guardian.init(newRoot, '1. New')
  guardian.rememberSession('moved', oldRoot)
  const session = { id: 'moved' }

  let handler: ReturnType<typeof createStateHandler> | undefined
  const routes: Record<string, Handler> = {}
  const ctx = {
    webServer: { register: (route: { path: string; handler: Handler }) => (routes[route.path] = route.handler, () => {}) },
    effect: (fn: () => unknown) => fn(),
    workingDirectory: {
      get: (target: unknown) => {
        assert.equal(target, session)
        return newRoot
      },
    },
    get: (name: string) => name === 'agents'
      ? { get: (id: string) => id === 'moved' ? { session } : undefined }
      : undefined,
  } as unknown as PluginCtx
  registerHttp(ctx, guardian)
  handler = routes['/guardian/api/state'] as ReturnType<typeof createStateHandler>

  const moved = await call(handler!, '/guardian/api/state?session=moved')
  assert.equal(moved.body.value.root, newRoot)
  assert.equal(moved.body.value.state.requirements[0].text, 'New')
  assert.deepEqual(Object.keys(routes).sort(), [
    '/guardian/api/blind-accept', '/guardian/api/blind-accept-stop', '/guardian/api/events', '/guardian/api/init', '/guardian/api/requirement',
    '/guardian/api/requirement-cancel', '/guardian/api/requirement-done', '/guardian/api/state',
  ])
})

test('state endpoint resolves a stored session through workspaceFiles.scopeOf after restart', async () => {
  const guardian = new RequirementGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-http-'))
  await guardian.init(root, '1. Persisted')
  const scopes: string[] = []
  let handler: ReturnType<typeof createStateHandler> | undefined
  const routes: Record<string, Handler> = {}
  const ctx = {
    webServer: { register: (route: { path: string; handler: Handler }) => (routes[route.path] = route.handler, () => {}) },
    effect: (fn: () => unknown) => fn(),
    workingDirectory: { get: () => { throw new Error('no live agent expected') } },
    get: (name: string) => {
      if (name === 'agents') return { get: () => undefined }
      if (name === 'workspaceFiles') return {
        scopeOf: async (sessionId: string) => {
          scopes.push(sessionId)
          return sessionId === 'stored' ? { sessionId, workspaceRoot: root } : undefined
        },
      }
      return undefined
    },
  } as unknown as PluginCtx
  registerHttp(ctx, guardian)
  handler = routes['/guardian/api/state'] as ReturnType<typeof createStateHandler>

  const known = await call(handler!, '/guardian/api/state?session=stored')
  assert.equal(known.status, 200)
  assert.equal(known.body.value.root, root)
  assert.equal(known.body.value.state.requirements[0].text, 'Persisted')

  const missing = await call(handler!, '/guardian/api/state?session=missing')
  assert.equal(missing.status, 200)
  assert.equal(missing.body.value.root, null)
  assert.equal(missing.body.value.state, null)
  assert.deepEqual(scopes, ['stored', 'missing'])
})

test('state endpoint treats a throwing workspaceFiles.scopeOf as an unresolved session', async () => {
  const guardian = new RequirementGuardian()
  let handler: ReturnType<typeof createStateHandler> | undefined
  const routes: Record<string, Handler> = {}
  const ctx = {
    webServer: { register: (route: { path: string; handler: Handler }) => (routes[route.path] = route.handler, () => {}) },
    effect: (fn: () => unknown) => fn(),
    workingDirectory: { get: () => { throw new Error('no live agent expected') } },
    get: (name: string) => {
      if (name === 'agents') return { get: () => undefined }
      if (name === 'workspaceFiles') return {
        scopeOf: async (sessionId: string) => {
          throw new Error(`unknown session: ${sessionId}`)
        },
      }
      return undefined
    },
  } as unknown as PluginCtx
  registerHttp(ctx, guardian)
  handler = routes['/guardian/api/state'] as ReturnType<typeof createStateHandler>

  const missing = await call(handler!, '/guardian/api/state?session=unknown')
  assert.equal(missing.status, 200)
  assert.equal(missing.body.ok, true)
  assert.equal(missing.body.value.root, null)
  assert.equal(missing.body.value.state, null)
})

type FakeRes = EventEmitter & {
  statusCode: number
  headers: Record<string, string>
  chunks: string[]
  destroyed?: boolean
  writableEnded?: boolean
  writableFinished?: boolean
  setHeader(name: string, value: string): void
  write(chunk: string): boolean
  end(chunk?: string): void
}

function eventStream(url: string, method = 'GET', headers: HttpHeaders = { host: 'localhost' }) {
  const req = new EventEmitter() as EventEmitter & { url: string; method: string; headers: HttpHeaders }
  req.url = url
  req.method = method
  req.headers = headers
  const res = new EventEmitter() as FakeRes
  res.statusCode = 0
  res.headers = {}
  res.chunks = []
  res.setHeader = (name, value) => { res.headers[name] = value }
  res.write = (chunk) => { res.chunks.push(chunk); return true }
  res.end = (chunk) => { if (chunk) res.chunks.push(chunk) }
  return { req, res }
}

const dataFrames = (res: FakeRes) => res.chunks
  .filter((chunk) => chunk.startsWith('data: '))
  .map((chunk) => JSON.parse(chunk.slice('data: '.length)))

test('events endpoint sends the current state, updates on changes and closes cleanly', async () => {
  const guardian = new RequirementGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-sse-'))
  await guardian.init(root, '1. A')
  const { req, res } = eventStream('/guardian/api/events')
  createEventsHandler(guardian)(req as unknown as HttpReq, res as unknown as HttpRes)
  await tick()

  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'text/event-stream; charset=utf-8')
  assert.equal(res.headers['cache-control'], 'no-cache, no-transform')
  assert.equal(res.chunks[0], ': connected\n\n')
  const initial = dataFrames(res)
  assert.equal(initial.length, 1)
  assert.equal(initial[0].ok, true)
  assert.equal(initial[0].value.root, root)
  assert.equal(initial[0].value.state.requirements[0].text, 'A')

  await guardian.setRequirementStatus(root, 'R01', 'done')
  await tick()
  const updated = dataFrames(res)
  assert.ok(updated.length >= 2)
  assert.equal(updated.at(-1).value.state.requirements[0].status, 'done')

  res.emit('close')
  const before = res.chunks.length
  await guardian.setRequirementStatus(root, 'R01', 'cancelled')
  await tick()
  assert.equal(res.chunks.length, before)
})

test('events endpoint rejects non-GET methods', async () => {
  const guardian = new RequirementGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-sse-'))
  await guardian.init(root, '1. A')
  const { req, res } = eventStream('/guardian/api/events', 'POST')
  createEventsHandler(guardian)(req as unknown as HttpReq, res as unknown as HttpRes)
  assert.equal(res.statusCode, 405)
  const body = JSON.parse(res.chunks.join(''))
  assert.equal(body.ok, false)
  assert.equal(body.error.code, 'method-error')
})

class CountingGuardian extends RequirementGuardian {
  reads = 0
  subscriptions = 0
  override async status(root: string) {
    this.reads += 1
    return super.status(root)
  }
  override subscribe(listener: (root: string) => void): () => void {
    this.subscriptions += 1
    const unsubscribe = super.subscribe(listener)
    return () => {
      this.subscriptions -= 1
      unsubscribe()
    }
  }
}

const trustCode = (headers: HttpHeaders | undefined, trustedHosts?: readonly string[]): string | undefined => {
  const result = checkRequestTrust(headers, trustedHosts ? { trustedHosts } : {})
  return result.ok ? undefined : result.code
}

test('parseAuthority accepts only strict host[:port] authorities', () => {
  assert.deepEqual(parseAuthority('localhost:3000'), { hostname: 'localhost', port: '3000', authority: 'localhost:3000' })
  assert.deepEqual(parseAuthority('127.0.0.1'), { hostname: '127.0.0.1', authority: '127.0.0.1' })
  assert.deepEqual(parseAuthority('[0:0:0:0:0:0:0:1]:5173'), { hostname: '::1', port: '5173', authority: '[::1]:5173' })
  assert.deepEqual(parseAuthority('DEVBOX.Local:8080'), { hostname: 'devbox.local', port: '8080', authority: 'devbox.local:8080' })
  for (const invalid of [
    '', ' localhost', 'localhost ', 'http://localhost', 'localhost/path', 'user@localhost',
    'localhost:0', 'localhost:65536', 'localhost:abc', 'localhost:', 'localhost:080', 'localhost:80:90',
    '::1', '[::1', '[::1]x', '[::1]:', '[not-v6]:80', '999.999.999.999', 'host name',
  ]) {
    assert.equal(parseAuthority(invalid), undefined, `expected invalid authority: ${JSON.stringify(invalid)}`)
  }
})

test('checkRequestTrust accepts loopback Host values and rejects missing, invalid or untrusted hosts', () => {
  for (const host of [
    'localhost', 'LOCALHOST', 'localhost:3000', '127.0.0.1', '127.0.0.1:8080', '127.255.1.2:9',
    '[::1]', '[::1]:5173', '[0:0:0:0:0:0:0:1]:5173',
  ]) {
    assert.equal(trustCode({ host }), undefined, `expected trusted host: ${host}`)
  }
  assert.equal(trustCode({}), 'host-missing')
  assert.equal(trustCode(undefined), 'host-missing')
  assert.equal(trustCode({ host: '' }), 'host-invalid')
  assert.equal(trustCode({ host: 'localhost:0' }), 'host-invalid')
  assert.equal(trustCode({ host: 'http://localhost' }), 'host-invalid')
  assert.equal(trustCode({ host: 'localhost', Host: 'localhost' }), 'host-invalid')
  assert.equal(trustCode({ host: ['localhost', 'localhost'] }), 'host-invalid')
  assert.equal(trustCode({ host: 'example.test' }), 'host-not-trusted')
  assert.equal(trustCode({ host: 'example.test:8080' }), 'host-not-trusted')
  assert.equal(trustCode({ host: '127.0.0.256' }), 'host-invalid')
  assert.equal(trustCode({ host: '::1' }), 'host-invalid')
})

test('checkRequestTrust honors the explicit trustedHosts authority allowlist including ports', () => {
  const trustedHosts = ['devbox.local:8080', '192.168.1.20', '[fd00::1]:3000']
  assert.equal(trustCode({ host: 'devbox.local:8080' }, trustedHosts), undefined)
  assert.equal(trustCode({ host: 'DEVBOX.LOCAL:8080' }, trustedHosts), undefined)
  assert.equal(trustCode({ host: '192.168.1.20' }, trustedHosts), undefined)
  assert.equal(trustCode({ host: '192.168.1.20:4000' }, trustedHosts), undefined)
  assert.equal(trustCode({ host: '[fd00::1]:3000' }, trustedHosts), undefined)
  assert.equal(trustCode({ host: '[FD00::1]:3000' }, trustedHosts), undefined)
  assert.equal(trustCode({ host: 'devbox.local' }, trustedHosts), 'host-not-trusted')
  assert.equal(trustCode({ host: 'devbox.local:9090' }, trustedHosts), 'host-not-trusted')
  assert.equal(trustCode({ host: '192.168.1.21' }, trustedHosts), 'host-not-trusted')
  assert.equal(trustCode({ host: '[fd00::1]:3001' }, trustedHosts), 'host-not-trusted')
  assert.equal(trustCode({ host: 'other.test' }, trustedHosts), 'host-not-trusted')
  // An empty allowlist keeps the loopback-only default.
  assert.equal(trustCode({ host: 'localhost' }, []), undefined)
  assert.equal(trustCode({ host: 'devbox.local:8080' }, []), 'host-not-trusted')
})

test('checkRequestTrust rejects cross-site Sec-Fetch-Site and mismatched or malformed Origin', () => {
  const host = 'localhost:3000'
  for (const site of ['same-origin', 'same-site', 'none', 'SAME-ORIGIN']) {
    assert.equal(trustCode({ host, 'sec-fetch-site': site }), undefined)
  }
  assert.equal(trustCode({ host }), undefined)
  for (const site of ['cross-site', ' Cross-Site ', 'same-origin, cross-site']) {
    assert.equal(trustCode({ host, 'sec-fetch-site': site }), 'cross-site')
  }
  assert.equal(trustCode({ host: 'localhost', 'sec-fetch-site': 'cross-site' }), 'cross-site')
  // Matching Origin authority (host and explicit port) is allowed, scheme is not compared.
  assert.equal(trustCode({ host, origin: 'http://localhost:3000' }), undefined)
  assert.equal(trustCode({ host, origin: 'https://LOCALHOST:3000' }), undefined)
  assert.equal(trustCode({ host: 'devbox.local:8080', origin: 'http://devbox.local:8080' }, ['devbox.local:8080']), undefined)
  // Different port, different host, opaque or malformed origins are rejected.
  assert.equal(trustCode({ host, origin: 'http://localhost:3001' }), 'origin-mismatch')
  assert.equal(trustCode({ host, origin: 'http://localhost' }), 'origin-mismatch')
  assert.equal(trustCode({ host: 'localhost', origin: 'http://localhost:3000' }), 'origin-mismatch')
  assert.equal(trustCode({ host, origin: 'http://evil.test' }), 'origin-mismatch')
  assert.equal(trustCode({ host, origin: 'null' }), 'origin-invalid')
  assert.equal(trustCode({ host, origin: '' }), 'origin-invalid')
  assert.equal(trustCode({ host, origin: 'http://localhost:3000/path' }), 'origin-invalid')
  assert.equal(trustCode({ host, origin: 'file://localhost' }), 'origin-invalid')
  assert.equal(trustCode({ host, origin: ['http://localhost:3000', 'http://localhost:3000'] }), 'origin-invalid')
})

test('state endpoint returns 403 before resolving or reading state for untrusted requests', async () => {
  const guardian = new CountingGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-trust-'))
  await guardian.init(root, '1. Secret')
  const resolved: string[] = []
  const handler = createStateHandler(guardian, (sessionId) => {
    resolved.push(sessionId)
    return root
  })
  const cases: Array<[HttpHeaders, string]> = [
    [{}, 'host-missing'],
    [{ host: 'evil.test' }, 'host-not-trusted'],
    [{ host: 'localhost:3000', origin: 'http://evil.test' }, 'origin-mismatch'],
    [{ host: 'localhost', 'sec-fetch-site': 'cross-site' }, 'cross-site'],
  ]
  for (const [headers, code] of cases) {
    const response = await call(handler, '/guardian/api/state?session=secret', 'GET', headers)
    assert.equal(response.status, 403)
    assert.equal(response.body.ok, false)
    assert.equal(response.body.error.code, code)
  }
  assert.equal(guardian.reads, 0)
  assert.deepEqual(resolved, [])

  const allowed = await call(handler, '/guardian/api/state?session=secret', 'GET', {
    host: 'localhost:3000', origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin',
  })
  assert.equal(allowed.status, 200)
  assert.equal(allowed.body.value.state.requirements[0].text, 'Secret')
  assert.equal(guardian.reads, 1)
  assert.deepEqual(resolved, ['secret'])
})

test('events endpoint returns 403 before opening the stream or subscribing', async () => {
  const guardian = new CountingGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-trust-sse-'))
  await guardian.init(root, '1. A')
  const resolved: string[] = []
  const handler = createEventsHandler(guardian, (sessionId) => {
    resolved.push(sessionId)
    return root
  })
  for (const headers of [
    {} as HttpHeaders,
    { host: 'evil.test' },
    { host: 'localhost', 'sec-fetch-site': 'cross-site' },
    { host: 'localhost:3000', origin: 'http://localhost:4000' },
  ]) {
    const { req, res } = eventStream('/guardian/api/events?session=s1', 'GET', headers)
    handler(req as unknown as HttpReq, res as unknown as HttpRes)
    assert.equal(res.statusCode, 403)
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
    assert.equal(res.chunks.some((chunk) => chunk.startsWith(':') || chunk.startsWith('data:')), false)
    assert.equal(JSON.parse(res.chunks.join('')).ok, false)
  }
  assert.equal(guardian.subscriptions, 0)
  assert.equal(guardian.reads, 0)
  assert.deepEqual(resolved, [])
})

test('registerHttp applies the trust check inside both exact route handlers and passes trustedHosts', async () => {
  const guardian = new RequirementGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-route-trust-'))
  await guardian.init(root, '1. Route')
  const routes: Record<string, Handler> = {}
  const ctx = {
    webServer: { register: (route: { path: string; handler: Handler }) => (routes[route.path] = route.handler, () => {}) },
    effect: (fn: () => unknown) => fn(),
    workingDirectory: { get: () => { throw new Error('no live agent expected') } },
    get: () => undefined,
  } as unknown as PluginCtx
  registerHttp(ctx, guardian, { trustedHosts: ['schopfloor.test:8443'] })
  const state = routes['/guardian/api/state']!
  const events = routes['/guardian/api/events']!

  const rejectedState = await call(state, '/guardian/api/state', 'GET', { host: 'evil.test' })
  assert.equal(rejectedState.status, 403)
  const allowedState = await call(state, '/guardian/api/state', 'GET', {
    host: 'schopfloor.test:8443', origin: 'http://schopfloor.test:8443',
  })
  assert.equal(allowedState.status, 200)
  assert.equal(allowedState.body.value.state.requirements[0].text, 'Route')
  const wrongPort = await call(state, '/guardian/api/state', 'GET', { host: 'schopfloor.test:9443' })
  assert.equal(wrongPort.status, 403)

  const rejected = eventStream('/guardian/api/events', 'GET', { host: 'evil.test' })
  events(rejected.req as unknown as HttpReq, rejected.res as unknown as HttpRes)
  assert.equal(rejected.res.statusCode, 403)
  assert.equal(rejected.res.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(rejected.res.chunks.some((chunk) => chunk.startsWith(':') || chunk.startsWith('data:')), false)

  const allowed = eventStream('/guardian/api/events', 'GET', { host: 'schopfloor.test:8443' })
  events(allowed.req as unknown as HttpReq, allowed.res as unknown as HttpRes)
  assert.equal(allowed.res.statusCode, 200)
  await tick()
  assert.equal(allowed.res.chunks[0], ': connected\n\n')
  allowed.res.emit('close')
})

test('events endpoint limits concurrent connections per session and frees slots on close, abort and error', async () => {
  const guardian = new RequirementGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-sse-limit-'))
  await guardian.init(root, '1. Limit')
  const handler = createEventsHandler(guardian)
  const streams = Array.from({ length: 8 }, () => eventStream('/guardian/api/events?session=s1'))
  for (const stream of streams) handler(stream.req as unknown as HttpReq, stream.res as unknown as HttpRes)
  await tick()
  for (const stream of streams) assert.equal(stream.res.statusCode, 200)

  const ninth = eventStream('/guardian/api/events?session=s1')
  handler(ninth.req as unknown as HttpReq, ninth.res as unknown as HttpRes)
  assert.equal(ninth.res.statusCode, 429)
  assert.equal(ninth.res.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(ninth.res.chunks.some((chunk) => chunk.startsWith(':') || chunk.startsWith('data:')), false)
  const limitBody = JSON.parse(ninth.res.chunks.join(''))
  assert.equal(limitBody.ok, false)
  assert.equal(limitBody.error.code, 'too-many-connections')

  // The limit is per session.
  const other = eventStream('/guardian/api/events?session=s2')
  handler(other.req as unknown as HttpReq, other.res as unknown as HttpRes)
  assert.equal(other.res.statusCode, 200)

  streams[0]!.res.emit('close')
  const afterClose = eventStream('/guardian/api/events?session=s1')
  handler(afterClose.req as unknown as HttpReq, afterClose.res as unknown as HttpRes)
  assert.equal(afterClose.res.statusCode, 200)

  streams[1]!.req.emit('aborted')
  const afterAbort = eventStream('/guardian/api/events?session=s1')
  handler(afterAbort.req as unknown as HttpReq, afterAbort.res as unknown as HttpRes)
  assert.equal(afterAbort.res.statusCode, 200)

  streams[2]!.res.emit('error')
  const afterError = eventStream('/guardian/api/events?session=s1')
  handler(afterError.req as unknown as HttpReq, afterError.res as unknown as HttpRes)
  assert.equal(afterError.res.statusCode, 200)

  await tick()
  for (const stream of [...streams, other, afterClose, afterAbort, afterError]) stream.res.emit('close')
})

test('events endpoint checks destroyed and writableEnded before writing and releases the slot', async () => {
  const guardian = new CountingGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-sse-state-'))
  await guardian.init(root, '1. State')
  const handler = createEventsHandler(guardian, undefined, { maxConnectionsPerSession: 1 })

  const live = eventStream('/guardian/api/events')
  handler(live.req as unknown as HttpReq, live.res as unknown as HttpRes)
  await tick()
  assert.equal(live.res.statusCode, 200)
  assert.equal(guardian.subscriptions, 1)

  const blocked = eventStream('/guardian/api/events')
  handler(blocked.req as unknown as HttpReq, blocked.res as unknown as HttpRes)
  assert.equal(blocked.res.statusCode, 429)

  const before = live.res.chunks.length
  live.res.writableEnded = true
  await guardian.setRequirementStatus(root, 'R01', 'done')
  await tick()
  assert.equal(live.res.chunks.length, before)
  assert.equal(live.res.chunks.some((chunk) => chunk.startsWith('data:') && chunk.includes('"done"')), false)
  assert.equal(guardian.subscriptions, 0)

  const afterEnded = eventStream('/guardian/api/events')
  handler(afterEnded.req as unknown as HttpReq, afterEnded.res as unknown as HttpRes)
  assert.equal(afterEnded.res.statusCode, 200)
  await tick()
  afterEnded.res.emit('close')

  // A response that is already destroyed never gets SSE headers or bytes written.
  const destroyed = eventStream('/guardian/api/events')
  destroyed.res.destroyed = true
  handler(destroyed.req as unknown as HttpReq, destroyed.res as unknown as HttpRes)
  await tick()
  assert.deepEqual(destroyed.res.chunks, [])
  assert.equal(guardian.subscriptions, 0)
  const afterDestroyed = eventStream('/guardian/api/events')
  handler(afterDestroyed.req as unknown as HttpReq, afterDestroyed.res as unknown as HttpRes)
  assert.equal(afterDestroyed.res.statusCode, 200)
  await tick()
  afterDestroyed.res.emit('close')
})

test('events endpoint bounds backpressure to one pending frame and resumes on drain', async () => {
  const guardian = new RequirementGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-sse-bp-'))
  await guardian.init(root, '1. BP')
  const handler = createEventsHandler(guardian, undefined, { heartbeatMs: 60_000 })
  const { req, res } = eventStream('/guardian/api/events')
  let blocked = false
  let writes = 0
  res.write = (chunk) => {
    writes += 1
    res.chunks.push(chunk)
    return !blocked
  }
  handler(req as unknown as HttpReq, res as unknown as HttpRes)
  await tick()
  // connected banner + initial snapshot
  assert.equal(writes, 2)

  blocked = true
  await guardian.setRequirementStatus(root, 'R01', 'done')
  await tick()
  assert.equal(writes, 3)
  // Further updates and heartbeats must not call write while backpressured.
  await guardian.setRequirementStatus(root, 'R01', 'open')
  await tick()
  assert.equal(writes, 3)
  assert.equal(dataFrames(res).length, 2)
  // The frame that caused backpressure is in the stream buffer; the newer snapshot waits.
  assert.equal(dataFrames(res).at(-1)?.value.state.requirements[0].status, 'done')

  blocked = false
  res.emit('drain')
  await tick()
  // Only the latest pending snapshot is flushed, in one frame.
  assert.equal(writes, 4)
  assert.equal(dataFrames(res).length, 3)
  assert.equal(dataFrames(res).at(-1)?.value.state.requirements[0].status, 'open')
  res.emit('drain')
  await tick()
  assert.equal(writes, 4)

  res.emit('close')
})

test('heartbeat writes are skipped while the stream is backpressured', async () => {
  const guardian = new RequirementGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-sse-bp-heartbeat-'))
  await guardian.init(root, '1. BP heartbeat')
  const handler = createEventsHandler(guardian, undefined, { heartbeatMs: 10 })
  const { req, res } = eventStream('/guardian/api/events')
  let blocked = false
  res.write = (chunk) => {
    res.chunks.push(chunk)
    return !blocked
  }
  handler(req as unknown as HttpReq, res as unknown as HttpRes)
  await tick(35)
  assert.ok(res.chunks.includes(': ping\n\n'))

  blocked = true
  await guardian.setRequirementStatus(root, 'R01', 'done')
  await tick()
  const pings = res.chunks.filter((chunk) => chunk === ': ping\n\n').length
  await tick(60)
  assert.equal(res.chunks.filter((chunk) => chunk === ': ping\n\n').length, pings)
  res.emit('close')
})

test('events endpoint clears the heartbeat timer and subscription on close, abort and error', async () => {
  const guardian = new CountingGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-sse-cleanup-'))
  await guardian.init(root, '1. Cleanup')
  const handler = createEventsHandler(guardian, undefined, { heartbeatMs: 10 })

  const stream = eventStream('/guardian/api/events?session=hb')
  handler(stream.req as unknown as HttpReq, stream.res as unknown as HttpRes)
  await tick(35)
  assert.ok(stream.res.chunks.includes(': ping\n\n'))
  assert.equal(guardian.subscriptions, 1)
  stream.res.emit('close')
  assert.equal(guardian.subscriptions, 0)
  const afterClose = stream.res.chunks.length
  await tick(35)
  assert.equal(stream.res.chunks.length, afterClose)

  const aborted = eventStream('/guardian/api/events?session=hb2')
  handler(aborted.req as unknown as HttpReq, aborted.res as unknown as HttpRes)
  await tick()
  assert.equal(guardian.subscriptions, 1)
  aborted.req.emit('aborted')
  assert.equal(guardian.subscriptions, 0)
  const afterAbort = aborted.res.chunks.length
  await tick(35)
  assert.equal(aborted.res.chunks.length, afterAbort)

  const errored = eventStream('/guardian/api/events?session=hb3')
  handler(errored.req as unknown as HttpReq, errored.res as unknown as HttpRes)
  await tick()
  assert.equal(guardian.subscriptions, 1)
  errored.res.emit('error')
  assert.equal(guardian.subscriptions, 0)
  const afterError = errored.res.chunks.length
  await tick(35)
  assert.equal(errored.res.chunks.length, afterError)
})

test('sidebar mutation handlers initialize the manifest, add requirements and confirm done', async () => {
  const guardian = new RequirementGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-http-actions-'))
  guardian.rememberSession('sess-actions', root)
  const init = createInitHandler(guardian)
  const add = createAddRequirementHandler(guardian)
  const done = createConfirmDoneHandler(guardian)
  const cancel = createCancelRequirementHandler(guardian)

  const wrongMethod = await call(init, '/guardian/api/init', 'GET')
  assert.equal(wrongMethod.status, 405)

  const untrusted = await call(init, '/guardian/api/init', 'POST', { host: 'evil.test' }, {
    session: 'sess-actions', text: '1. First',
  })
  assert.equal(untrusted.status, 403)
  assert.equal(await guardian.status(root), undefined)

  const crossSite = await call(init, '/guardian/api/init', 'POST', {
    host: 'localhost', 'sec-fetch-site': 'cross-site',
  }, { session: 'sess-actions', text: '1. First' })
  assert.equal(crossSite.status, 403)
  assert.equal(await guardian.status(root), undefined)

  const wrongType = await call(init, '/guardian/api/init', 'POST', {
    host: 'localhost', 'content-type': 'text/plain',
  }, { session: 'sess-actions', text: '1. First' })
  assert.equal(wrongType.status, 415)

  const missingSession = await call(init, '/guardian/api/init', 'POST', { host: 'localhost' }, { text: '1. First' })
  assert.equal(missingSession.status, 400)

  const unknownSession = await call(init, '/guardian/api/init', 'POST', { host: 'localhost' }, {
    session: 'nobody', text: '1. First',
  })
  assert.equal(unknownSession.status, 404)
  assert.equal(unknownSession.body.error.code, 'session-not-found')

  const unknownField = await call(init, '/guardian/api/init', 'POST', { host: 'localhost' }, {
    session: 'sess-actions', text: '1. First', replace: true,
  })
  assert.equal(unknownField.status, 400)
  assert.equal(await guardian.status(root), undefined)

  const created = await call(init, '/guardian/api/init', 'POST', { host: 'localhost' }, {
    session: 'sess-actions', text: '1. First\n2. Second',
  })
  assert.equal(created.status, 200)
  assert.equal(created.body.ok, true)
  assert.equal(created.body.value.root, root)
  assert.deepEqual(created.body.value.state.requirements.map((r: any) => r.id), ['R01', 'R02'])

  const existing = await call(init, '/guardian/api/init', 'POST', { host: 'localhost' }, {
    session: 'sess-actions', text: '1. Other',
  })
  assert.equal(existing.status, 409)
  assert.equal(existing.body.error.code, 'MANIFEST_EXISTS')
  assert.equal((await guardian.status(root))?.requirements.length, 2)

  const invalidJson = await call(add, '/guardian/api/requirement', 'POST', { host: 'localhost' }, '{')
  assert.equal(invalidJson.status, 400)
  assert.equal(invalidJson.body.error.code, 'invalid-request')

  const added = await call(add, '/guardian/api/requirement', 'POST', { host: 'localhost' }, {
    session: 'sess-actions', text: '3. Third',
  })
  assert.equal(added.status, 200)
  assert.deepEqual(added.body.value.added.map((r: any) => r.id), ['R03'])
  assert.equal(added.body.value.added[0].status, 'open')

  const doneResponse = await call(done, '/guardian/api/requirement-done', 'POST', { host: 'localhost' }, {
    session: 'sess-actions', id: 'R03',
  })
  assert.equal(doneResponse.status, 200)
  assert.equal(doneResponse.body.value.requirement.status, 'done')
  assert.equal((await guardian.status(root))?.requirements.find((r) => r.id === 'R03')?.status, 'done')

  const unknownRequirement = await call(done, '/guardian/api/requirement-done', 'POST', { host: 'localhost' }, {
    session: 'sess-actions', id: 'R99',
  })
  assert.equal(unknownRequirement.status, 404)
  assert.equal(unknownRequirement.body.error.code, 'UNKNOWN_REQUIREMENT')

  const badMethod = await call(done, '/guardian/api/requirement-done', 'GET')
  assert.equal(badMethod.status, 405)

  const cancelled = await call(cancel, '/guardian/api/requirement-cancel', 'POST', { host: 'localhost' }, {
    session: 'sess-actions', id: 'R02', note: 'No longer needed',
  })
  assert.equal(cancelled.status, 200)
  assert.equal(cancelled.body.value.requirement.status, 'cancelled')
  assert.equal((await guardian.status(root))?.requirements.find((r) => r.id === 'R02')?.status, 'cancelled')

  const tooLarge = await call(add, '/guardian/api/requirement', 'POST', {
    host: 'localhost', 'content-length': String(1024 * 1024 + 1),
  }, { session: 'sess-actions', text: '4. Fourth' })
  assert.equal(tooLarge.status, 413)
  assert.equal(tooLarge.body.error.code, 'payload-too-large')

  const [first, second] = await Promise.all([
    call(add, '/guardian/api/requirement', 'POST', { host: 'localhost' }, { session: 'sess-actions', text: '4. Fourth' }),
    call(add, '/guardian/api/requirement', 'POST', { host: 'localhost' }, { session: 'sess-actions', text: '5. Fifth' }),
  ])
  assert.equal(first.status, 200)
  assert.equal(second.status, 200)
  const finalIds = (await guardian.status(root))?.requirements.map((r) => r.id)
  assert.deepEqual(finalIds, ['R01', 'R02', 'R03', 'R04', 'R05'])
})

test('a running blind acceptance is visible in the state, refuses a second start and can be stopped', async () => {
  const guardian = new RequirementGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-http-stop-'))
  guardian.rememberSession('s', root)
  await guardian.init(root, '1. First')
  const runner = { audit: async () => ({ childId: 'a', result: new Promise(() => undefined) }) } as unknown as TaskRunner
  const accept = createBlindAcceptHandler(guardian, runner, () => ({ session: { id: 's' } }))
  const post = (handler: typeof accept, path: string) => call(handler, path, 'POST', { host: 'localhost' }, { session: 's' })
  const first = post(accept, '/guardian/api/blind-accept')
  while (!guardian.isAcceptanceRunning(root)) await new Promise((resolve) => setImmediate(resolve))
  const state = await call(createStateHandler(guardian), '/guardian/api/state?session=s')
  assert.equal(state.body.value.acceptanceRunning, true)
  const second = await post(accept, '/guardian/api/blind-accept')
  assert.deepEqual([second.status, second.body.error.code], [409, 'ACCEPTANCE_RUNNING'])
  const stop = await post(createStopAcceptHandler(guardian), '/guardian/api/blind-accept-stop')
  assert.equal(stop.body.value.stopped, true)
  const stopped = await first
  assert.deepEqual([stopped.status, stopped.body.error.code], [409, 'ACCEPTANCE_STOPPED'])
})

test('blind acceptance handler runs only for a live agent session and stores the report', async () => {
  const guardian = new RequirementGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-http-blind-'))
  guardian.rememberSession('sess-blind', root)
  await guardian.init(root, '1. First')
  const live = { session: { id: 'sess-blind' }, ctx: {} }
  let auditedAgent: unknown
  let auditedCwd: string | undefined
  const runner = {
    run: async () => { throw new Error('run must not be called by blind acceptance') },
    audit: async (_prompt: string, exec: { agent?: unknown }, cwd?: string) => {
      auditedAgent = exec.agent
      auditedCwd = cwd
      return { childId: 'auditor-1', result: Promise.resolve({ ok: true, text: 'No mismatches' }) }
    },
  } as unknown as TaskRunner
  const handler = createBlindAcceptHandler(guardian, runner, (session) => session === 'sess-blind' ? live : undefined)

  const response = await call(handler, '/guardian/api/blind-accept', 'POST', { host: 'localhost' }, { session: 'sess-blind' })
  assert.equal(response.status, 200)
  assert.equal(response.body.ok, true)
  assert.equal(response.body.value.root, root)
  assert.equal(response.body.value.acceptance.report, 'No mismatches')
  assert.equal(auditedAgent, live)
  assert.equal(auditedCwd, root)
  assert.equal((await guardian.status(root))?.acceptance?.report, 'No mismatches')

  const unavailable = createBlindAcceptHandler(guardian, runner, () => undefined)
  const dead = await call(unavailable, '/guardian/api/blind-accept', 'POST', { host: 'localhost' }, { session: 'sess-blind' })
  assert.equal(dead.status, 409)
  assert.equal(dead.body.error.code, 'agent-unavailable')
  const noRunner = await call(
    createBlindAcceptHandler(guardian, undefined, () => live),
    '/guardian/api/blind-accept', 'POST', { host: 'localhost' }, { session: 'sess-blind' },
  )
  assert.equal(noRunner.status, 503)
  assert.equal(noRunner.body.error.code, 'blind-accept-unavailable')
  const extraField = await call(handler, '/guardian/api/blind-accept', 'POST', { host: 'localhost' }, {
    session: 'sess-blind', force: true,
  })
  assert.equal(extraField.status, 400)
})

test('every route asks DSH to admit only authenticated requests', () => {
  const routes: { path: string; auth?: unknown }[] = []
  const ctx = {
    webServer: { register: (route: { path: string; auth?: unknown }) => (routes.push(route), () => {}) },
    effect: (fn: () => unknown) => fn(),
    get: () => undefined,
  } as unknown as PluginCtx
  registerHttp(ctx, new RequirementGuardian())
  assert.equal(routes.length, 8)
  assert.deepEqual(routes.filter((route) => route.auth !== 'required').map((route) => route.path), [])
})
