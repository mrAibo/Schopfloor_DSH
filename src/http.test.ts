import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  AgentsLike, HttpReq, HttpRes, PluginCtx, SessionLike, WorkspaceFilesLike,
} from './dsh.js'
import { createStateHandler, registerHttp, type SessionRootResolver } from './http.js'
import { RequirementGuardian } from './service.js'

function mockRes() {
  let body = ''
  const headers: Record<string, string> = {}
  const res: HttpRes = {
    statusCode: 0,
    setHeader(n, v) { headers[n.toLowerCase()] = v },
    end(b = '') { body = b },
  }
  return { res, headers, json: () => JSON.parse(body) }
}

async function project(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'guardian-http-'))
  await mkdir(join(root, '.git'))
  return root
}

/** Registers the HTTP layer against a minimal PluginCtx and returns the state route handler. */
function registerWith(overrides: {
  agents?: AgentsLike
  workspaceFiles?: WorkspaceFilesLike
  workingDirectory?: (session: SessionLike) => string
}) {
  const routes: Array<{ path: string; handler: (req: HttpReq, res: HttpRes) => void | Promise<void> }> = []
  const ctx = {
    webServer: {
      register(route: { path: string; handler: (req: HttpReq, res: HttpRes) => void | Promise<void> }) {
        routes.push(route)
        return () => {}
      },
    },
    effect(fn: () => (() => void) | void) { fn(); return undefined },
    workingDirectory: {
      get: overrides.workingDirectory ?? (() => { throw new Error('workingDirectory.get must not be called') }),
    },
    get(name: string) {
      if (name === 'agents') return overrides.agents
      if (name === 'workspaceFiles') return overrides.workspaceFiles
      return undefined
    },
  } as unknown as PluginCtx
  const guardian = new RequirementGuardian()
  registerHttp(ctx, guardian)
  const route = routes.find((r) => r.path === '/guardian/api/state')
  assert.ok(route, 'state route was not registered')
  return { guardian, handler: route.handler }
}

test('createStateHandler: legacy no-session uses lastRoot; explicit or empty session never does', async () => {
  const guardian = new RequirementGuardian()
  const root = await project()
  await guardian.init(root, '1. Feature A')
  const handler = createStateHandler(guardian)

  const post = mockRes()
  await handler({ method: 'POST', url: '/guardian/api/state' }, post.res)
  assert.equal(post.res.statusCode, 405)

  const legacy = mockRes()
  await handler({ method: 'GET', url: '/guardian/api/state' }, legacy.res)
  assert.equal(legacy.res.statusCode, 200)
  assert.equal(legacy.json().value.root, root)
  assert.equal(legacy.json().value.state.requirements[0].text, 'Feature A')

  for (const url of ['/guardian/api/state?session=unknown', '/guardian/api/state?session=']) {
    const explicit = mockRes()
    await handler({ method: 'GET', url }, explicit.res)
    assert.equal(explicit.res.statusCode, 200)
    assert.equal(explicit.json().value.root, null)
    assert.equal(explicit.json().value.state, null)
  }

  guardian.rememberSession('s1', root)
  const known = mockRes()
  await handler({ method: 'GET', url: '/guardian/api/state?session=s1' }, known.res)
  assert.equal(known.json().value.root, root)
  assert.equal(known.json().value.state.requirements.length, 1)
})

test('createStateHandler: resolver wins over the learned session map; unknown sessions stay empty', async () => {
  const guardian = new RequirementGuardian()
  const oldRoot = await project()
  const newRoot = await project()
  await guardian.init(oldRoot, '1. Old')
  await guardian.init(newRoot, '1. New')
  guardian.rememberSession('s1', oldRoot)
  const resolver: SessionRootResolver = (session) => (session === 's1' ? newRoot : undefined)
  const handler = createStateHandler(guardian, resolver)

  const r = mockRes()
  await handler({ method: 'GET', url: '/guardian/api/state?session=s1' }, r.res)
  assert.equal(r.json().value.root, newRoot)
  assert.equal(r.json().value.state.requirements[0].text, 'New')

  const unknown = mockRes()
  await handler({ method: 'GET', url: '/guardian/api/state?session=s2' }, unknown.res)
  assert.equal(unknown.json().value.root, null)
  assert.equal(unknown.json().value.state, null)
})

test('registerHttp resolves a live session via agents.get and passes the real Session to workingDirectory.get', async () => {
  const root = await project()
  const session: SessionLike = { id: 'live-session' }
  const seen: SessionLike[] = []
  const { guardian, handler } = registerWith({
    agents: { get: (id) => (id === 'live-session' ? { session } : undefined) },
    workingDirectory: (value) => { seen.push(value); return root },
  })
  await guardian.init(root, '1. Live feature')

  const r = mockRes()
  await handler({ method: 'GET', url: '/guardian/api/state?session=live-session' }, r.res)
  assert.equal(r.res.statusCode, 200)
  assert.equal(r.json().value.root, root)
  assert.equal(r.json().value.state.requirements[0].text, 'Live feature')
  assert.equal(seen.length, 1)
  assert.equal(seen[0], session)
})

test('registerHttp resolves a saved session via workspaceFiles.scopeOf without touching lastRoot', async () => {
  const root = await project()
  const scopes: string[] = []
  const { guardian, handler } = registerWith({
    agents: { get: () => undefined },
    workspaceFiles: {
      async scopeOf(id) {
        scopes.push(id)
        return id === 'saved-session' ? { sessionId: id, workspaceRoot: root } : undefined
      },
    },
  })
  await guardian.init(root, '1. Saved feature')

  const saved = mockRes()
  await handler({ method: 'GET', url: '/guardian/api/state?session=saved-session' }, saved.res)
  assert.equal(saved.json().value.root, root)
  assert.equal(saved.json().value.state.requirements[0].text, 'Saved feature')
  assert.deepEqual(scopes, ['saved-session'])

  const missing = mockRes()
  await handler({ method: 'GET', url: '/guardian/api/state?session=missing-session' }, missing.res)
  assert.equal(missing.json().value.root, null)
  assert.equal(missing.json().value.state, null)
})

test('registerHttp falls back to the learned session map when DSH services fail, never to lastRoot for explicit sessions', async () => {
  const root = await project()
  const { guardian, handler } = registerWith({
    agents: { get: () => { throw new Error('agents unavailable') } },
    workspaceFiles: { async scopeOf() { throw new Error('scopes unavailable') } },
  })
  await guardian.init(root, '1. Learned feature')
  guardian.rememberSession('known-session', root)

  const known = mockRes()
  await handler({ method: 'GET', url: '/guardian/api/state?session=known-session' }, known.res)
  assert.equal(known.json().value.root, root)

  const unknown = mockRes()
  await handler({ method: 'GET', url: '/guardian/api/state?session=unknown-session' }, unknown.res)
  assert.equal(unknown.json().value.root, null)
  assert.equal(unknown.json().value.state, null)
})
