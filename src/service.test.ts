import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchTask, runBlindAcceptance, type RunResult, type TaskRunner } from './orchestrator.js'
import { RequirementGuardian } from './service.js'

const tmp = () => mkdtemp(join(tmpdir(), 'guardian-svc-'))
const exec = { agent: { session: { id: 's1' } }, signal: new AbortController().signal }

/** Фальшивый раннер: результат завершается вручную. */
function fakeRunner() {
  const calls: { prompt: string }[] = []
  let finish!: (r: RunResult) => void
  const runner: TaskRunner = {
    async run(_t, prompt) { calls.push({ prompt }); return { childId: 'child-1', result: new Promise<RunResult>((r) => (finish = r)) } },
    async audit(prompt) { calls.push({ prompt }); return { childId: 'audit-1', result: Promise.resolve({ ok: true, text: 'No mismatches' }) } },
  }
  return { runner, calls, finish: (r: RunResult) => finish(r) }
}
const settle = () => new Promise((r) => setTimeout(r, 30))

test('init: creates R01.., refuses second init without replace and empty text', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  const s = await g.init(root, '1. A\n2. B')
  assert.deepEqual(s.requirements.map((r) => [r.id, r.text, r.status]), [['R01', 'A', 'open'], ['R02', 'B', 'open']])
  assert.equal(s.sourceText, '1. A\n2. B')
  await assert.rejects(g.init(root, 'X'), { code: 'MANIFEST_EXISTS' })
  await assert.rejects(g.init(await tmp(), '  '), { code: 'EMPTY_TEXT' })
})

test('init with replace archives the whole previous state', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '- old one')
  await g.init(root, '- new one', { replace: true })
  const dir = join(root, '.dsh', 'guardian-archive')
  const files = await readdir(dir)
  assert.equal(files.length, 1)
  assert.match(files[0]!, /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.json$/)
  assert.equal(JSON.parse(await readFile(join(dir, files[0]!), 'utf8')).requirements[0].text, 'old one')
  assert.equal((await g.status(root))?.requirements[0]?.text, 'new one')
})

test('addRequirements continues numbering, keeps old data, extends sourceText', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await assert.rejects(g.addRequirements(root, 'x'), { code: 'NO_MANIFEST' })
  await g.init(root, Array.from({ length: 12 }, (_, i) => `${i + 1}. req ${i + 1}`).join('\n'))
  await g.setRequirementStatus(root, 'R03', 'done')
  const task = await g.addTask(root, { title: 't', description: 'd', requirementIds: ['R01'] })
  const added = await g.addRequirements(root, '- brand new')
  assert.deepEqual(added.map((r) => [r.id, r.status]), [['R13', 'open']])
  const s = (await g.status(root))!
  assert.equal(s.requirements.find((r) => r.id === 'R03')?.status, 'done')
  assert.equal(s.requirements.find((r) => r.id === 'R01')?.status, 'in-progress')
  assert.deepEqual(s.tasks.map((t) => t.id), [task.id])
  assert.match(s.sourceText, /Added \d{4}-\d{2}-\d{2}: - brand new$/)
  await assert.rejects(g.addRequirements(root, ' '), { code: 'EMPTY_TEXT' })
})

test('addTask: unknown ID refused without creating a task; ok -> in-progress', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A\n2. B')
  await assert.rejects(g.addTask(root, { title: 't', description: 'd', requirementIds: ['R01', 'R99'] }), { code: 'UNKNOWN_REQUIREMENT' })
  assert.equal((await g.status(root))!.tasks.length, 0)
  const t = await g.addTask(root, { title: 't', description: 'd', requirementIds: ['R02'] })
  assert.equal(t.id, 'T01')
  const s = (await g.status(root))!
  assert.deepEqual(s.requirements.map((r) => r.status), ['open', 'in-progress'])
})

test('runner completion marks task done/failed and never touches requirement statuses', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A\n2. B')
  const f = fakeRunner()
  const t1 = await launchTask(g, f.runner, root, { title: 'one', description: 'd', requirementIds: ['R01'] }, exec)
  assert.equal(t1.childId, 'child-1')
  assert.match(f.calls[0]!.prompt, /A/)
  assert.doesNotMatch(f.calls[0]!.prompt, /\bB\b/) // чужое требование не попадает в промпт
  f.finish({ ok: true, text: 'built it' })
  await settle()
  let s = (await g.status(root))!
  assert.equal(s.tasks[0]?.status, 'done')
  assert.equal(s.tasks[0]?.summary, 'built it')
  assert.equal(s.requirements[0]?.status, 'in-progress')
  await launchTask(g, f.runner, root, { title: 'two', description: 'd', requirementIds: ['R02'] }, exec)
  f.finish({ ok: false, text: '', error: 'boom' })
  await settle()
  s = (await g.status(root))!
  assert.deepEqual([s.tasks[1]?.status, s.tasks[1]?.error], ['failed', 'boom'])
  assert.equal(s.requirements[1]?.status, 'in-progress')
})

test('runner.run failure marks the task failed and leaves its requirements open', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A\n2. B')
  const runner: TaskRunner = {
    async run() { throw new Error('spawn failed') },
    async audit() { throw new Error('unused') },
  }
  await assert.rejects(
    launchTask(g, runner, root, { title: 't', description: 'd', requirementIds: ['R01'] }, exec),
    (e: Error) => e.message === 'spawn failed',
  )
  const s = (await g.status(root))!
  assert.deepEqual([s.tasks[0]?.status, s.tasks[0]?.error], ['failed', 'spawn failed'])
  assert.deepEqual(s.requirements.map((r) => r.status), ['open', 'open'])
})

test('blind acceptance stores the report and leaves requirement statuses alone', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const r = await runBlindAcceptance(g, fakeRunner().runner, root, exec)
  assert.equal(r?.report, 'No mismatches')
  const s = (await g.status(root))!
  assert.equal(s.acceptance?.report, 'No mismatches')
  assert.equal(s.requirements[0]?.status, 'open')
})

test('blind acceptance passes the project root as cwd and falls back for an empty report', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  let auditCwd: string | undefined
  const runner: TaskRunner = {
    async run() { throw new Error('unused') },
    async audit(_prompt, _exec, cwd) {
      auditCwd = cwd
      return { childId: 'audit-1', result: Promise.resolve({ ok: true, text: '' }) }
    },
  }
  const r = await runBlindAcceptance(g, runner, root, exec)
  assert.equal(auditCwd, root)
  assert.equal(r?.report, 'No output returned by acceptance reviewer.')
  assert.equal((await g.status(root))?.acceptance?.report, 'No output returned by acceptance reviewer.')
})

test('blind acceptance drops the report when the manifest is replaced during the audit', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const runner: TaskRunner = {
    async run() { throw new Error('unused') },
    async audit() {
      await g.init(root, '1. B', { replace: true })
      return { childId: 'audit-1', result: Promise.resolve({ ok: true, text: 'old report' }) }
    },
  }
  await assert.rejects(runBlindAcceptance(g, runner, root, exec), {
    code: 'NO_MANIFEST', message: /replaced during blind acceptance/,
  })
  const s = (await g.status(root))!
  assert.equal(s.requirements[0]?.text, 'B')
  assert.equal(s.requirements[0]?.status, 'open')
  assert.equal(s.acceptance, undefined)
})

test('resume marks running tasks interrupted', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  await g.addTask(root, { title: 't', description: 'd', requirementIds: ['R01'] })
  const r = await new RequirementGuardian().resume(root)
  assert.deepEqual(r?.interrupted.map((t) => t.id), ['T01'])
  assert.deepEqual(r?.live, [])
  assert.equal(r?.state.tasks[0]?.status, 'interrupted')
  assert.equal((await g.status(root))!.tasks[0]?.status, 'interrupted')
  assert.equal(await g.resume(await tmp()), undefined)
})

test('init with replace raises revision strictly above the old one', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '- a')
  await g.setRequirementStatus(root, 'R01', 'done')
  const before = (await g.status(root))!.revision
  const after = await g.init(root, '- b', { replace: true })
  assert.ok(after.revision > before)
})

test('late result of a subagent from a replaced manifest is dropped, not applied to the new T01', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  const finishers: Record<string, (r: RunResult) => void> = {}
  let n = 0
  const runner: TaskRunner = {
    async run() { const childId = `child-${++n}`; return { childId, result: new Promise<RunResult>((r) => (finishers[childId] = r)) } },
    async audit() { throw new Error('unused') },
  }
  await g.init(root, '1. A')
  await launchTask(g, runner, root, { title: 'old', description: 'd', requirementIds: ['R01'] }, exec)
  await g.init(root, '1. B', { replace: true })
  const fresh = await launchTask(g, runner, root, { title: 'new', description: 'd', requirementIds: ['R01'] }, exec)
  assert.deepEqual([fresh.id, fresh.childId], ['T01', 'child-2'])
  finishers['child-1']!({ ok: true, text: 'stale result' })
  await settle()
  let t = (await g.status(root))!.tasks[0]!
  assert.deepEqual([t.title, t.status, t.summary], ['new', 'running', undefined])
  finishers['child-2']!({ ok: true, text: 'fresh result' })
  await settle()
  t = (await g.status(root))!.tasks[0]!
  assert.deepEqual([t.status, t.summary], ['done', 'fresh result'])
})

test('replace during runner.run does not mask the error or leave the subagent result unhandled', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  let rejectChild!: (error: Error) => void
  const runner: TaskRunner = {
    async run() {
      await g.init(root, '1. B', { replace: true })
      return { childId: 'orphan-1', result: new Promise<RunResult>((_, reject) => { rejectChild = reject }) }
    },
    async audit() { throw new Error('unused') },
  }
  await assert.rejects(
    launchTask(g, runner, root, { title: 'old', description: 'd', requirementIds: ['R01'] }, exec),
    (e: Error) => {
      assert.match(e.message, /manifest was replaced/)
      assert.equal((e as { cause?: { code?: string } }).cause?.code, 'UNKNOWN_TASK')
      return true
    },
  )
  rejectChild(new Error('orphan failed'))
  await settle()
  const s = (await g.status(root))!
  assert.deepEqual(s.tasks, [])
  assert.equal(s.requirements[0]?.text, 'B')
})

test('runner.run error survives a replace that happens while the subagent is starting', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const runner: TaskRunner = {
    async run() {
      await g.init(root, '1. B', { replace: true })
      throw new Error('spawn failed')
    },
    async audit() { throw new Error('unused') },
  }
  await assert.rejects(
    launchTask(g, runner, root, { title: 'old', description: 'd', requirementIds: ['R01'] }, exec),
    (e: Error) => e.message === 'spawn failed',
  )
  const s = (await g.status(root))!
  assert.deepEqual(s.tasks, [])
  assert.equal(s.requirements[0]?.text, 'B')
})

test('resume keeps a task running while its subagent is live in this process', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const f = fakeRunner()
  const task = await launchTask(g, f.runner, root, { title: 'live', description: 'd', requirementIds: ['R01'] }, exec)
  const resumed = await g.resume(root)
  assert.deepEqual(resumed?.live.map((t) => t.id), [task.id])
  assert.deepEqual(resumed?.interrupted, [])
  assert.equal(resumed?.state.tasks[0]?.status, 'running')
  assert.equal((await g.status(root))!.tasks[0]?.status, 'running')
  f.finish({ ok: true, text: 'finished' })
  await settle()
  assert.equal((await g.status(root))!.tasks[0]?.status, 'done')
  assert.deepEqual((await g.resume(root))?.live, [])
})

test('a transient failure to persist childId does not leave a finished task running', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const f = fakeRunner()
  let failLink = true
  const original = g.updateTask.bind(g)
  g.updateTask = async (rootArg, id, patch, expect) => {
    if (failLink && patch.childId !== undefined && patch.status === undefined) {
      failLink = false
      throw new Error('transient manifest write failure')
    }
    return original(rootArg, id, patch, expect)
  }
  await assert.rejects(
    launchTask(g, f.runner, root, { title: 't', description: 'd', requirementIds: ['R01'] }, exec),
    /transient manifest write failure/,
  )
  assert.equal((await g.status(root))!.tasks[0]?.status, 'running')
  f.finish({ ok: true, text: 'finished anyway' })
  await settle()
  const t = (await g.status(root))!.tasks[0]!
  assert.deepEqual([t.status, t.childId, t.summary], ['done', 'child-1', 'finished anyway'])
})

test('requirements reject duplicates and oversized input', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await assert.rejects(g.init(root, '1. Same\n2. same'), { code: 'DUPLICATE_REQUIREMENT' })
  await assert.rejects(g.init(root, 'x'.repeat(200_001)), { code: 'TEXT_TOO_LONG' })
  await g.init(root, '1. A')
  await assert.rejects(g.addRequirements(root, 'a'), { code: 'DUPLICATE_REQUIREMENT' })
  await assert.rejects(g.addTask(root, { title: '', description: 'd', requirementIds: ['R01'] }), { code: 'EMPTY_TITLE' })
  await assert.rejects(g.addTask(root, { title: 't', description: 'd', requirementIds: ['R99'] }), { code: 'UNKNOWN_REQUIREMENT' })
})
