import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PluginCtx, ToolDefinition, UserQuestionsLike } from './dsh.js'
import { apply, inject } from './index.js'
import { buildAuditPrompt } from './orchestrator.js'
import { RequirementGuardian } from './service.js'
import { decideRequirementStatus, decideRequirementStatuses } from './tools.js'
import type { Task } from './types.js'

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

test('buildAuditPrompt includes declared artifacts, acceptance criteria and deterministic evidence result', () => {
  const at = '2026-01-01T00:00:00.000Z'
  const item: Task = {
    id: 'T01', title: 't', description: 'd', requirementIds: ['R01'], status: 'done',
    artifacts: ['src/a.ts'], acceptance: ['tests pass'], createdAt: at, updatedAt: at,
  }
  const ok = buildAuditPrompt('1. A', '/work/proj', { tasks: [item], report: { ok: true, failures: [] } })
  assert.ok(ok.includes('src/a.ts') && ok.includes('tests pass'))
  assert.match(ok, /Deterministic evidence check result: OK/)
  assert.doesNotMatch(ok, /\btask\b|\bstatus\b/i)

  const failed = buildAuditPrompt('1. A', '/work/proj', {
    tasks: [item],
    report: {
      ok: false,
      failures: [{ taskId: 'T01', artifact: 'src/a.ts', code: 'EVIDENCE_MISSING', message: 'Artifact "src/a.ts" is missing.' }],
    },
  })
  assert.match(failed, /Deterministic evidence check result: FAILED/)
  assert.match(failed, /EVIDENCE_MISSING/)
  assert.match(failed, /src\/a\.ts/)
  assert.match(failed, /T01/)
  assert.doesNotMatch(failed, /\btask\b|\bstatus\b/i)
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

test('decideRequirementStatuses applies non-cancelled decisions atomically', async () => {
  const { g, root } = await setup()
  const r = await decideRequirementStatuses(g, root, [
    { id: 'R01', status: 'done', note: 'ok' },
    { id: 'R02', status: 'in-progress', note: '' },
  ], undefined, exec)
  assert.equal(r.changed, true)
  assert.equal(r.message, 'Updated 2 requirements: R01 is now done; R02 is now in-progress.')
  const s = (await g.status(root))!
  assert.deepEqual([s.requirements[0]?.status, s.requirements[0]?.note], ['done', 'ok'])
  assert.deepEqual([s.requirements[1]?.status, s.requirements[1]?.note], ['in-progress', undefined])
})

test('decideRequirementStatuses validates every decision before changing anything', async () => {
  const { g, root } = await setup()
  const path = join(root, '.dsh', 'guardian-state.json')
  const before = await readFile(path, 'utf8')
  await assert.rejects(decideRequirementStatuses(g, root, [
    { id: 'R01', status: 'done' }, { id: 'R99', status: 'done' },
  ], undefined, exec), { code: 'UNKNOWN_REQUIREMENT' })
  await assert.rejects(decideRequirementStatuses(g, root, [
    { id: 'R01', status: 'done' }, { id: 'R01', status: 'in-progress' },
  ], undefined, exec), { code: 'INVALID_ARGUMENT' })
  assert.equal(await readFile(path, 'utf8'), before)
  assert.deepEqual((await g.status(root))!.requirements.map((r) => r.status), ['open', 'open'])
})

test('decideRequirementStatuses confirms cancellation once and is all-or-nothing', async () => {
  const { g, root } = await setup()
  const no = askWith(['No'])
  const refused = await decideRequirementStatuses(g, root, [
    { id: 'R01', status: 'done' }, { id: 'R02', status: 'cancelled' },
  ], no.ask, exec)
  assert.equal(refused.changed, false)
  assert.equal(no.seen.length, 1)
  assert.deepEqual((await g.status(root))!.requirements.map((r) => r.status), ['open', 'open'])
  const yes = askWith(['Yes'])
  const applied = await decideRequirementStatuses(g, root, [
    { id: 'R01', status: 'done' }, { id: 'R02', status: 'cancelled', note: 'no longer needed' },
  ], yes.ask, exec)
  assert.equal(applied.changed, true)
  assert.equal(yes.seen.length, 1)
  assert.match(yes.seen[0].questions[0].question, /R02/)
  assert.doesNotMatch(yes.seen[0].questions[0].question, /R01/)
  assert.deepEqual((await g.status(root))!.requirements.map((r) => r.status), ['done', 'cancelled'])
})

test('guardian_update_requirement accepts a batch through one tool call', async () => {
  const tools: ToolDefinition[] = []
  const root = await mkdtemp(join(tmpdir(), 'guardian-batch-'))
  const ctx = {
    tools: { register: (d: ToolDefinition) => (tools.push(d), () => {}) }, subagents: {},
    workingDirectory: { get: () => root }, webServer: { register: () => () => {} },
    effect: (fn: () => unknown) => fn(), provide: () => {}, get: () => undefined,
  } as unknown as PluginCtx
  apply(ctx)
  const call = (name: string, args: unknown) => tools.find((t) => t.name === name)!.execute(args as never, exec)
  await call('guardian_init', { text: '1. A\n2. B' })
  const result = await call('guardian_update_requirement', {
    updates: [{ id: 'R01', status: 'done', note: 'checked' }, { id: 'R02', status: 'in-progress' }],
  })
  assert.match(String(result), /Updated 2 requirements: R01 is now done; R02 is now in-progress\./)
  const state = JSON.parse(await readFile(join(root, '.dsh', 'guardian-state.json'), 'utf8')) as { requirements: { status: string; note?: string }[] }
  assert.deepEqual(state.requirements.map((r) => [r.status, r.note]), [['done', 'checked'], ['in-progress', undefined]])
  await assert.rejects(call('guardian_update_requirement', { id: 'R01', updates: [{ id: 'R01', status: 'done' }] }), { code: 'INVALID_ARGUMENT' })
  await assert.rejects(call('guardian_update_requirement', { updates: [{ id: 'R01', status: 'done', extra: true }] }), { code: 'INVALID_ARGUMENT' })
  await assert.rejects(call('guardian_update_requirement', { updates: [{ id: 'R01', status: 'done' }, { id: 'R01', status: 'in-progress' }] }), { code: 'INVALID_ARGUMENT' })
})

test('apply registers all eight tools and provides ctx.requirementGuardian', () => {
  const tools: ToolDefinition[] = [], provided: Record<string, unknown> = {}, routes: string[] = []
  const ctx = {
    tools: { register: (d: ToolDefinition) => (tools.push(d), () => {}) },
    subagents: {}, workingDirectory: { get: () => '.' },
    webServer: { register: (r: { path: string }) => (routes.push(r.path), () => {}) },
    effect: (fn: () => unknown) => fn(), provide: (n: string, v: unknown) => { provided[n] = v }, get: () => undefined,
  } as unknown as PluginCtx
  apply(ctx)
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'guardian_add_requirement', 'guardian_add_task', 'guardian_add_tasks', 'guardian_blind_accept', 'guardian_init', 'guardian_resume', 'guardian_status', 'guardian_update_requirement',
  ])
  const params = (n: string) => tools.find((t) => t.name === n)!.parameters as { properties: Record<string, unknown>; required?: string[] }
  assert.deepEqual(Object.keys(params('guardian_add_task').properties), ['title', 'description', 'requirementIds', 'artifacts', 'acceptance'])
  assert.deepEqual(params('guardian_add_task').required, ['title', 'description', 'requirementIds'])
  assert.equal((params('guardian_add_task') as { additionalProperties?: unknown }).additionalProperties, false)
  assert.equal(params('guardian_update_requirement').required, undefined)
  assert.deepEqual(Object.keys(params('guardian_update_requirement').properties), ['id', 'status', 'note', 'updates'])
  assert.deepEqual(params('guardian_init').required, ['text'])
  assert.deepEqual(params('guardian_add_tasks').required, ['tasks'])
  assert.ok(provided.requirementGuardian instanceof RequirementGuardian)
  assert.deepEqual(routes, [
    '/guardian/api/state', '/guardian/api/events',
    '/guardian/api/init', '/guardian/api/requirement', '/guardian/api/requirement-done',
    '/guardian/api/requirement-cancel', '/guardian/api/blind-accept', '/guardian/api/blind-accept-stop',
  ])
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

test('guardian_add_task passes artifacts/acceptance, rejects invalid values and tools reject extra arguments', async () => {
  const tools: ToolDefinition[] = []
  const root = await mkdtemp(join(tmpdir(), 'guardian-artifacts-'))
  const prompts: string[] = []
  const ctx = {
    tools: { register: (d: ToolDefinition) => (tools.push(d), () => {}) },
    subagents: {
      async startActivation(spec: { prompt?: { text?: string }[] }) {
        prompts.push(spec.prompt?.[0]?.text ?? '')
        return { childId: 'child-1', result: new Promise(() => {}) }
      },
    },
    workingDirectory: { get: () => root }, webServer: { register: () => () => {} },
    effect: (fn: () => unknown) => fn(), provide: () => {}, get: () => undefined,
  } as unknown as PluginCtx
  apply(ctx)
  const call = (name: string, args: unknown) => tools.find((t) => t.name === name)!.execute(args as never, exec)
  await call('guardian_init', { text: '1. A' })

  await assert.rejects(
    call('guardian_add_task', { title: 't', description: 'd', requirementIds: ['R01'], artifacts: ['../x'] }),
    { code: 'INVALID_ARGUMENT' },
  )
  assert.equal(prompts.length, 0)
  await assert.rejects(
    call('guardian_update_requirement', { id: 'R01', status: 'in-progress', artifacts: ['src/a.ts'] }),
    { code: 'INVALID_ARGUMENT' },
  )
  await assert.rejects(
    call('guardian_update_requirement', { id: 'R01', status: 'in-progress', acceptance: ['x'] }),
    { code: 'INVALID_ARGUMENT' },
  )
  await assert.rejects(
    call('guardian_add_task', { title: 't', description: 'd', requirementIds: ['R01'], artifacts: ['src/a.ts'], extra: true }),
    { code: 'INVALID_ARGUMENT' },
  )
  assert.equal((await readFile(join(root, '.dsh', 'guardian-state.json'), 'utf8')).includes('"tasks": []'), true)

  await call('guardian_add_task', {
    title: 't', description: 'd', requirementIds: ['R01'],
    artifacts: ['src/a.ts', 'docs\\guide.md'], acceptance: ['  tests pass  ', 'build passes'],
  })
  const raw = JSON.parse(await readFile(join(root, '.dsh', 'guardian-state.json'), 'utf8')) as { tasks: any[] }
  assert.deepEqual(raw.tasks[0].artifacts, ['src/a.ts', 'docs\\guide.md'])
  assert.deepEqual(raw.tasks[0].acceptance, ['tests pass', 'build passes'])
  const lines = prompts[0]!.split('\n')
  for (const line of ['src/a.ts', 'docs\\guide.md', 'tests pass', 'build passes']) {
    assert.ok(lines.includes(line), `prompt should contain exact line ${JSON.stringify(line)}`)
  }
})

test('guardian_status shows the attempt journal and advisory budget without mutating states', async () => {
  const tools: ToolDefinition[] = []
  const root = await mkdtemp(join(tmpdir(), 'guardian-tools-status-'))
  const logs: string[] = []
  const ctx = {
    tools: { register: (d: ToolDefinition) => (tools.push(d), () => {}) },
    subagents: {
      async startActivation() {
        return {
          childId: 'child-1',
          result: Promise.resolve({ output: [{ type: 'text', text: 'done' }], stopReason: 'completed' }),
        }
      },
    },
    workingDirectory: { get: () => root }, webServer: { register: () => () => {} },
    logger: { info: (message: string) => logs.push(message) },
    effect: (fn: () => unknown) => fn(), provide: () => {}, get: () => undefined,
  } as unknown as PluginCtx
  apply(ctx, {
    models: { task: { provider: 'p', model: 'm1', reasoningEffort: 'high', maxTokens: 256 } },
    budget: { mode: 'advisory', maxRequests: 3, maxTokens: 500 },
  })
  const call = (name: string, args: unknown) => tools.find((t) => t.name === name)!.execute(args as never, exec)
  await call('guardian_init', { text: '1. A' })
  await call('guardian_add_task', { title: 'one', description: 'd', requirementIds: ['R01'] })
  const readState = async () => JSON.parse(await readFile(join(root, '.dsh', 'guardian-state.json'), 'utf8')) as any
  let before = await readState()
  for (let attempt = 0; attempt < 300 && before.tasks[0].status === 'running'; attempt++) {
    // Windows refuses to replace a file while it is being read, so do not read in a tight loop.
    await new Promise((resolve) => setTimeout(resolve, 50))
    before = await readState()
  }
  const compact = String(await call('guardian_status', {}))
  const full = String(await call('guardian_status', { detail: 'full' }))
  const after = JSON.parse(await readFile(join(root, '.dsh', 'guardian-state.json'), 'utf8')) as any
  assert.deepEqual(after, before)
  assert.equal(before.tasks[0].status, 'done')
  assert.equal(before.requirements[0].status, 'in-progress')
  assert.match(compact, /Progress: 0 of 1 requirements done\./)
  assert.match(compact, /R01 \[in-progress\] A/)
  assert.match(compact, /Attempt journal \(advisory, sanitized\):/)
  assert.match(compact, /compact view: 1 task attempt\(s\), 0 acceptance attempt\(s\); pass detail:"full" to print each record\./)
  assert.doesNotMatch(compact, /role=task|provider=p model=m1|T01 \[done\] one \(1 attempt\(s\)\):/)
  assert.match(compact, /Budget \(advisory only — never blocks tasks or acceptance\):/)
  assert.match(compact, /requests: 1 recorded attempt\(s\); advisory maxRequests=3 \(not a hard limit\)/)
  assert.match(compact, /tokens: unknown \(DSH does not expose exact token usage\); advisory maxTokens=500 \(not a hard limit\)/)
  assert.match(full, /Progress: 0 of 1 requirements done\./)
  assert.match(full, /Attempt journal \(advisory, sanitized\):/)
  assert.match(full, /T01 \[done\] one \(1 attempt\(s\)\):/)
  assert.match(full, /role=task .*classification=ok fallback=false/)
  assert.match(full, /provider=p model=m1 reasoningEffort=high maxTokens=256/)
  assert.match(full, /Budget \(advisory only — never blocks tasks or acceptance\):/)
  assert.match(full, /requests: 1 recorded attempt\(s\); advisory maxRequests=3 \(not a hard limit\)/)
  assert.match(full, /tokens: unknown \(DSH does not expose exact token usage\); advisory maxTokens=500 \(not a hard limit\)/)

  await assert.rejects(
    call('guardian_add_task', { title: 't', description: 'd', requirementIds: ['R01'], attempts: [] }),
    { code: 'INVALID_ARGUMENT' },
  )
  await assert.rejects(
    call('guardian_update_requirement', { id: 'R01', status: 'done', attempts: [] }),
    { code: 'INVALID_ARGUMENT' },
  )
  await assert.rejects(
    call('guardian_status', { attempts: [] }),
    { code: 'INVALID_ARGUMENT' },
  )
  await assert.rejects(
    call('guardian_status', { detail: 'verbose' }),
    { code: 'INVALID_ARGUMENT' },
  )
  const unchanged = JSON.parse(await readFile(join(root, '.dsh', 'guardian-state.json'), 'utf8')) as any
  assert.deepEqual(unchanged, before)
  assert.equal(logs.join('\n').includes('secret'), false)
})

test('guardian_status and logs never contain provider secrets from a failed launch', async () => {
  const tools: ToolDefinition[] = []
  const root = await mkdtemp(join(tmpdir(), 'guardian-tools-secrets-'))
  const logs: string[] = []
  const secretError = 'Authorization: Bearer SECRET-TOOL-TOKEN api_key=TOPSECRET'
  const ctx = {
    tools: { register: (d: ToolDefinition) => (tools.push(d), () => {}) },
    subagents: {
      async startActivation() {
        throw Object.assign(new Error(secretError), { status: 503 })
      },
    },
    workingDirectory: { get: () => root }, webServer: { register: () => () => {} },
    logger: { info: (message: string) => logs.push(message) },
    effect: (fn: () => unknown) => fn(), provide: () => {}, get: () => undefined,
  } as unknown as PluginCtx
  apply(ctx, {
    models: { task: { provider: 'p', model: 'm1', fallbacks: [{ model: 'm2' }] } },
    budget: { maxRequests: 1 },
  })
  const call = (name: string, args: unknown) => tools.find((t) => t.name === name)!.execute(args as never, exec)
  await call('guardian_init', { text: '1. A' })
  await assert.rejects(call('guardian_add_task', { title: 'one', description: 'd', requirementIds: ['R01'] }))
  const compact = String(await call('guardian_status', {}))
  const status = String(await call('guardian_status', { detail: 'full' }))
  const raw = await readFile(join(root, '.dsh', 'guardian-state.json'), 'utf8')
  for (const secret of ['SECRET-TOOL-TOKEN', 'TOPSECRET']) {
    assert.equal(compact.includes(secret), false, `compact status leaked ${secret}`)
    assert.equal(status.includes(secret), false, `status leaked ${secret}`)
    assert.equal(raw.includes(secret), false, `state leaked ${secret}`)
    assert.equal(logs.join('\n').includes(secret), false, `logs leaked ${secret}`)
  }
  assert.match(compact, /Attempt journal \(advisory, sanitized\):/)
  assert.match(compact, /compact view: 2 task attempt\(s\), 0 acceptance attempt\(s\)/)
  assert.doesNotMatch(compact, /SECRET-TOOL-TOKEN|TOPSECRET/)
  assert.match(status, /T01 \[failed\] one \(2 attempt\(s\)\):/)
  assert.match(status, /classification=transient fallback=false/)
  assert.match(status, /classification=transient fallback=true/)
  assert.match(status, /requests: 2 recorded attempt\(s\); advisory maxRequests=1 \(not a hard limit\)/)
  const state = JSON.parse(raw) as any
  assert.equal(state.requirements[0].status, 'open')
})

test('guardian_add_tasks validates the batch and runs independent tasks to completion', async () => {
  const tools: ToolDefinition[] = []
  const root = await mkdtemp(join(tmpdir(), 'guardian-batch-'))
  const prompts: string[] = []
  const ctx = {
    tools: { register: (d: ToolDefinition) => (tools.push(d), () => {}) },
    subagents: {
      async startActivation(spec: { prompt?: { text?: string }[] }) {
        prompts.push(spec.prompt?.[0]?.text ?? '')
        return {
          childId: `child-${prompts.length}`,
          result: Promise.resolve({ output: [{ type: 'text', text: 'ok' }], stopReason: 'completed' }),
        }
      },
    },
    workingDirectory: { get: () => root }, webServer: { register: () => () => {} },
    effect: (fn: () => unknown) => fn(), provide: () => {}, get: () => undefined,
  } as unknown as PluginCtx
  apply(ctx)
  const call = (name: string, args: unknown) => tools.find((t) => t.name === name)!.execute(args as never, exec)
  await call('guardian_init', { text: '1. A\n2. B' })
  await assert.rejects(call('guardian_add_tasks', { tasks: [] }), /non-empty array/)
  await assert.rejects(
    call('guardian_add_tasks', { tasks: [{ title: 't', description: 'd', requirementIds: ['R01'], extra: true }] }),
    /Task 1: unknown task field: extra/,
  )
  await assert.rejects(
    call('guardian_add_tasks', { tasks: [{ title: 't', description: 'd', requirementIds: ['R01'], artifacts: ['../x'] }] }),
    /Task 1:/,
  )
  assert.equal(prompts.length, 0)

  const report = String(await call('guardian_add_tasks', {
    tasks: [
      { title: 'one', description: 'first', requirementIds: ['R01'] },
      { title: 'two', description: 'second', requirementIds: ['R02'] },
    ],
  }))
  assert.match(report, /Batch finished \(2 task\(s\)\):/)
  assert.match(report, /T01 \[done\] one -> R01/)
  assert.match(report, /T02 \[done\] two -> R02/)
  const state = JSON.parse(await readFile(join(root, '.dsh', 'guardian-state.json'), 'utf8')) as any
  assert.equal(state.tasks.length, 2)
  assert.deepEqual(state.tasks.map((t: Task) => t.status), ['done', 'done'])
  assert.deepEqual(state.requirements.map((r: { status: string }) => r.status), ['in-progress', 'in-progress'])
})
