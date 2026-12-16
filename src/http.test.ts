import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HttpReq, HttpRes } from './dsh.js'
import { createStateHandler } from './http.js'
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
