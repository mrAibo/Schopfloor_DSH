import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PluginCtx, ToolDefinition, UserQuestionsLike } from './dsh.js'
import { apply, inject } from './index.js'
import { buildAuditPrompt } from './orchestrator.js'
import { RequirementGuardian } from './service.js'
import { decideRequirementStatus } from './tools.js'

const exec = { agent: { session: { id: 's1' } }, signal: new AbortController().signal }
const askWith = (answer: string[]) => {
  const seen: any[] = []
  const ask: UserQuestionsLike = { async ask(req) { seen.push(req); return { answers: [{ id: 'cancel', selected: answer }] } } }
  return { ask, seen }
}
async function setup() {
  const g = new RequirementGuardian(), root = await mkdtemp(join(tmpdir(), 'guardian-tools-'))
  await g.init(root, '1. A\n2. B')
  return { g, root }
}

test('buildAuditPrompt has source text and root, no IDs/statuses/tasks', () => {
  const p = buildAuditPrompt('1. Make a button\n2. Make it red', '/work/proj')
  assert.ok(p.includes('1. Make a button\n2. Make it red') && p.includes('/work/proj'))
  assert.doesNotMatch(p, /\b[RT]\d{2}\b|in-progress|cancelled|\bopen\b|\bdone\b|status|task/i)
  assert.ok(p.includes('.dsh/') && p.includes('guardian_*')) // state-файл лежит в корне проекта
})

test('cancelled: asks with approval intent, changes status only on "Yes"', async () => {
  const { g, root } = await setup()
  const yes = askWith(['Yes'])
  const r1 = await decideRequirementStatus(g, root, { id: 'R01', status: 'cancelled' }, yes.ask, exec)
  assert.equal(r1.changed, true)
  assert.equal((await g.status(root))!.requirements[0]?.status, 'cancelled')
  assert.equal(yes.seen[0].questions[0].intent.kind, 'approval')
  assert.equal(yes.seen[0].questions[0].intent.approve, 'Yes')
  for (const answer of [['No'], []]) {
    const r = await decideRequirementStatus(g, root, { id: 'R02', status: 'cancelled' }, askWith(answer).ask, exec)
    assert.equal(r.changed, false)
    assert.equal((await g.status(root))!.requirements[1]?.status, 'open')
  }
})

test('cancelled without user-questions service is refused; other statuses need no dialog', async () => {
  const { g, root } = await setup()
  assert.equal((await decideRequirementStatus(g, root, { id: 'R01', status: 'cancelled' }, undefined, exec)).changed, false)
  assert.equal((await g.status(root))!.requirements[0]?.status, 'open')
  assert.equal((await decideRequirementStatus(g, root, { id: 'R01', status: 'done' }, undefined, exec)).changed, true)
  await assert.rejects(decideRequirementStatus(g, root, { id: 'R77', status: 'done' }, undefined, exec), { code: 'UNKNOWN_REQUIREMENT' })
})

test('cancelled unknown requirement rejects without writing or opening a dialog', async () => {
  const { g, root } = await setup()
  const path = join(root, '.dsh', 'guardian-state.json')
  const before = await readFile(path, 'utf8')
  let writes = 0
  const original = g.setRequirementStatus.bind(g)
  g.setRequirementStatus = (rootArg, id, status, note) => {
    writes += 1
    return original(rootArg, id, status, note)
  }
  let asked = false
  const ask: UserQuestionsLike = { async ask() { asked = true; throw new Error('must not ask about an unknown requirement') } }
  await assert.rejects(decideRequirementStatus(g, root, { id: 'R99', status: 'cancelled' }, ask, exec), { code: 'UNKNOWN_REQUIREMENT' })
  assert.equal(writes, 0)
  assert.equal(asked, false)
  assert.equal(await readFile(path, 'utf8'), before)
})

test('cancelled without a manifest rejects NO_MANIFEST without writing or opening a dialog', async () => {
  const g = new RequirementGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-tools-'))
  let asked = false
  const ask: UserQuestionsLike = { async ask() { asked = true; throw new Error('must not ask without a manifest') } }
  await assert.rejects(decideRequirementStatus(g, root, { id: 'R01', status: 'cancelled' }, ask, exec), { code: 'NO_MANIFEST' })
  assert.equal(asked, false)
  await assert.rejects(readFile(join(root, '.dsh', 'guardian-state.json'), 'utf8'), { code: 'ENOENT' })
})

test('cancelled requirement is not changed when the manifest is replaced during the dialog', async () => {
  const { g, root } = await setup()
  const ask: UserQuestionsLike = {
    async ask() {
      await g.init(root, '1. Fresh', { replace: true })
      return { answers: [{ id: 'cancel', selected: ['Yes'] }] }
    },
  }
  await assert.rejects(
    decideRequirementStatus(g, root, { id: 'R01', status: 'cancelled' }, ask, exec),
    { code: 'UNKNOWN_REQUIREMENT', message: /Manifest was replaced before status update/ },
  )
  const s = (await g.status(root))!
  assert.deepEqual([s.requirements[0]?.text, s.requirements[0]?.status], ['Fresh', 'open'])
})

test('apply registers all seven tools and provides ctx.requirementGuardian', () => {
  const tools: ToolDefinition[] = [], provided: Record<string, unknown> = {}, routes: string[] = []
  const ctx = {
    tools: { register: (d: ToolDefinition) => (tools.push(d), () => {}) },
    subagents: {}, workingDirectory: { get: () => '.' },
    webServer: { register: (r: { path: string }) => (routes.push(r.path), () => {}) },
    effect: (fn: () => unknown) => fn(), provide: (n: string, v: unknown) => { provided[n] = v }, get: () => undefined,
  } as unknown as PluginCtx
  apply(ctx)
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'guardian_add_requirement', 'guardian_add_task', 'guardian_blind_accept', 'guardian_init', 'guardian_resume', 'guardian_status', 'guardian_update_requirement',
  ])
  const params = (n: string) => tools.find((t) => t.name === n)!.parameters as { properties: Record<string, unknown>; required?: string[] }
  assert.deepEqual(Object.keys(params('guardian_add_task').properties), ['title', 'description', 'requirementIds'])
  assert.deepEqual(params('guardian_update_requirement').required, ['id', 'status'])
  assert.deepEqual(params('guardian_init').required, ['text'])
  assert.ok(provided.requirementGuardian instanceof RequirementGuardian)
  assert.deepEqual(routes, ['/guardian/api/state', '/guardian/api/events'])
  assert.ok(inject.includes('subagents'))
})

test('tool call remembers the root under session.id (object session)', async () => {
  const tools: ToolDefinition[] = []
  const root = await mkdtemp(join(tmpdir(), 'guardian-sess-'))
  const seen: unknown[] = []
  const ctx = {
    tools: { register: (d: ToolDefinition) => (tools.push(d), () => {}) }, subagents: {},
    workingDirectory: { get: (s: unknown) => (seen.push(s), root) },
    webServer: { register: () => () => {} }, effect: (fn: () => unknown) => fn(), provide: () => {}, get: () => undefined,
  } as unknown as PluginCtx
  apply(ctx)
  const session = { id: 'sess-42' }
  await tools.find((t) => t.name === 'guardian_status')!.execute({}, { agent: { session }, signal: exec.signal })
  assert.equal(seen[0], session)
  const g = new RequirementGuardian()
  g.rememberSession(session.id, root)
  assert.equal(g.rootForSession('sess-42'), root)
})

test('guardian_update_requirement rejects a non-string note and keeps the requirement untouched', async () => {
  const tools: ToolDefinition[] = []
  const root = await mkdtemp(join(tmpdir(), 'guardian-note-'))
  const ctx = {
    tools: { register: (d: ToolDefinition) => (tools.push(d), () => {}) }, subagents: {},
    workingDirectory: { get: () => root }, webServer: { register: () => () => {} },
    effect: (fn: () => unknown) => fn(), provide: () => {}, get: () => undefined,
  } as unknown as PluginCtx
  apply(ctx)
  const call = (name: string, args: unknown) => tools.find((t) => t.name === name)!.execute(args as never, exec)
  await call('guardian_init', { text: '1. A' })
  await assert.rejects(call('guardian_update_requirement', { id: 'R01', status: 'done', note: { a: 1 } }), /"note" must be a string/)
  assert.doesNotMatch(String(await call('guardian_status', {})), /object Object|\[done\]/)
  assert.match(String(await call('guardian_update_requirement', { id: 'R01', status: 'done', note: 'ok' })), /R01 is now done/)
  await call('guardian_update_requirement', { id: 'R01', status: 'done', note: '' })
  const state = JSON.parse(await readFile(join(root, '.dsh', 'guardian-state.json'), 'utf8')) as { requirements: { note?: string }[] }
  assert.equal(state.requirements[0]?.note, undefined)
  await assert.rejects(
    call('guardian_add_task', { title: '   ', description: 'd', requirementIds: ['R01'] }),
    /"title" must not be empty/,
  )
  await assert.rejects(
    call('guardian_add_task', { title: 't', description: '   ', requirementIds: ['R01'] }),
    /"description" must not be empty/,
  )
})
