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

test('blind acceptance stores the report and leaves requirement statuses alone', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const r = await runBlindAcceptance(g, fakeRunner().runner, root, exec)
  assert.equal(r?.report, 'No mismatches')
  const s = (await g.status(root))!
  assert.equal(s.acceptance?.report, 'No mismatches')
  assert.equal(s.requirements[0]?.status, 'open')
})

test('resume marks running tasks interrupted', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  await g.addTask(root, { title: 't', description: 'd', requirementIds: ['R01'] })
  const r = await new RequirementGuardian().resume(root)
  assert.deepEqual(r?.interrupted.map((t) => t.id), ['T01'])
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

test('resume keeps live in-process tasks running', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const f = fakeRunner()
  await launchTask(g, f.runner, root, { title: 'live', description: 'd', requirementIds: ['R01'] }, exec)
  const sameProc = await g.resume(root)
  assert.equal(sameProc?.interrupted.length, 0)
  assert.equal(sameProc?.state.tasks[0]?.status, 'running')
  f.finish({ ok: true, text: 'done' })
  await settle()
  assert.equal((await g.status(root))!.tasks[0]?.status, 'done')
})

test('resume during a pending runner.run does not interrupt the live task', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  let releaseRun!: () => void
  let startedRun!: () => void
  const started = new Promise<void>((r) => (startedRun = r))
  let finish!: (r: RunResult) => void
  const runner: TaskRunner = {
    async run() {
      startedRun()
      await new Promise<void>((r) => (releaseRun = r))
      return { childId: 'child-live', result: new Promise<RunResult>((r) => (finish = r)) }
    },
    async audit() { throw new Error('unused') },
  }
  const launching = launchTask(g, runner, root, { title: 'live from start', description: 'd', requirementIds: ['R01'] }, exec)
  await started
  const resumed = await g.resume(root)
  assert.equal(resumed?.interrupted.length, 0)
  assert.equal(resumed?.state.tasks[0]?.status, 'running')
  releaseRun()
  const task = await launching
  assert.equal(task.childId, 'child-live')
  finish({ ok: true, text: 'finished' })
  await settle()
  assert.equal((await g.status(root))!.tasks[0]?.status, 'done')
})

test('a task finishes even when persisting its childId after runner.run fails', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const f = fakeRunner()
  const original = g.updateTask.bind(g)
  let failLink = true
  g.updateTask = async (r, id, patch, expect) => {
    if (failLink && patch.childId && patch.status === undefined) {
      failLink = false
      throw new Error('transient write failed')
    }
    return original(r, id, patch, expect)
  }
  await assert.rejects(
    launchTask(g, f.runner, root, { title: 'link fails', description: 'd', requirementIds: ['R01'] }, exec),
    /transient write failed/,
  )
  f.finish({ ok: true, text: 'finished despite link failure' })
  await settle()
  const t = (await g.status(root))!.tasks[0]!
  assert.deepEqual([t.childId, t.status, t.summary], ['child-1', 'done', 'finished despite link failure'])
})

test('launchTask rolls back open requirement to open if runner.run throws', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const failingRunner: TaskRunner = {
    async run() { throw new Error('spawn failed') },
    async audit() { throw new Error('unused') },
  }
  await assert.rejects(launchTask(g, failingRunner, root, { title: 't', description: 'd', requirementIds: ['R01'] }, exec), /spawn failed/)
  const s = (await g.status(root))!
  assert.equal(s.tasks[0]?.status, 'failed')
  assert.equal(s.tasks[0]?.error, 'spawn failed')
  assert.equal(s.requirements[0]?.status, 'open')
})

test('blind acceptance report is dropped if manifest is replaced mid-audit', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. Old')
  const runner: TaskRunner = {
    async run() { throw new Error('unused') },
    async audit() {
      await new Promise((r) => setTimeout(r, 15))
      await g.init(root, '1. New', { replace: true })
      return { childId: 'a1', result: Promise.resolve({ ok: true, text: 'stale report' }) }
    },
  }
  await assert.rejects(runBlindAcceptance(g, runner, root, exec), { code: 'NO_MANIFEST' })
  assert.equal((await g.status(root))?.acceptance, undefined)
})
