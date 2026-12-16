import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HttpReq, HttpRes, PluginCtx } from './dsh.js'
import { createStateHandler, registerHttp } from './http.js'
import { RequirementGuardian } from './service.js'

async function call(handler: ReturnType<typeof createStateHandler>, url: string, method = 'GET') {
  let body = ''
  const res: HttpRes = {
    statusCode: 0,
    setHeader() {},
    end(chunk) { body = chunk ?? '' },
  }
  await handler({ url, method } as HttpReq, res)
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
  const ctx = {
    webServer: { register: (route: { handler: ReturnType<typeof createStateHandler> }) => (handler = route.handler, () => {}) },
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

  const moved = await call(handler!, '/guardian/api/state?session=moved')
  assert.equal(moved.body.value.root, newRoot)
  assert.equal(moved.body.value.state.requirements[0].text, 'New')
})

test('state endpoint resolves a stored session through workspaceFiles.scopeOf after restart', async () => {
  const guardian = new RequirementGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-http-'))
  await guardian.init(root, '1. Persisted')
  const scopes: string[] = []
  let handler: ReturnType<typeof createStateHandler> | undefined
  const ctx = {
    webServer: { register: (route: { handler: ReturnType<typeof createStateHandler> }) => (handler = route.handler, () => {}) },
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
  const ctx = {
    webServer: { register: (route: { handler: ReturnType<typeof createStateHandler> }) => (handler = route.handler, () => {}) },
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

  const missing = await call(handler!, '/guardian/api/state?session=unknown')
  assert.equal(missing.status, 200)
  assert.equal(missing.body.ok, true)
  assert.equal(missing.body.value.root, null)
  assert.equal(missing.body.value.state, null)
})
