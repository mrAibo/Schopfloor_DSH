import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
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
const settle = () => new Promise((r) => setTimeout(r, 150))
/** Waits until every launched task has saved its result, however slow the disk is. */
async function taskSaved(g: RequirementGuardian) {
  const { live } = g as unknown as { live: Map<string, unknown> }
  for (const start = Date.now(); live.size > 0;) {
    assert.ok(Date.now() - start < 10_000, 'timed out waiting for the task result to be saved')
    await new Promise((r) => setTimeout(r, 5))
  }
}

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
  await taskSaved(g)
  let s = (await g.status(root))!
  assert.equal(s.tasks[0]?.status, 'done')
  assert.equal(s.tasks[0]?.summary, 'built it')
  assert.equal(s.requirements[0]?.status, 'in-progress')
  await launchTask(g, f.runner, root, { title: 'two', description: 'd', requirementIds: ['R02'] }, exec)
  f.finish({ ok: false, text: '', error: 'boom' })
  await taskSaved(g)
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
  await taskSaved(g)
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
  await taskSaved(g)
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
  await taskSaved(g)
  const t = (await g.status(root))!.tasks[0]!
  assert.deepEqual([t.status, t.childId, t.summary], ['done', 'child-1', 'finished anyway'])
})

test('a finished task stays done when saving its result fails for a moment', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const f = fakeRunner()
  let failures = 0
  const original = g.updateTask.bind(g)
  g.updateTask = async (rootArg, id, patch, expect, system) => {
    if (patch.status === 'done' && failures++ === 0) throw Object.assign(new Error('EPERM: rename'), { code: 'EPERM' })
    return original(rootArg, id, patch, expect, system)
  }
  const done = new Promise<void>((resolve) => {
    void launchTask(g, f.runner, root, { title: 't', description: 'd', requirementIds: ['R01'] }, exec, { onSettled: resolve })
      .then(() => f.finish({ ok: true, text: 'built it' }))
  })
  await done
  const t = (await g.status(root))!.tasks[0]!
  assert.deepEqual([t.status, t.summary, t.error], ['done', 'built it', undefined])
})

test('blind acceptance tells the reviewer to skip cancelled requirements and ignores their artifacts', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. Login page\n2. Dark theme')
  await g.addTask(root, { title: 't', description: 'd', requirementIds: ['R02'], artifacts: ['src/dark.css'] })
  await g.setRequirementStatus(root, 'R02', 'cancelled')
  let prompt = ''
  const runner = { audit: async (p: string) => { prompt = p; return { childId: 'a', result: Promise.resolve({ ok: true, text: 'No mismatches' }) } } } as unknown as TaskRunner
  const r = await runBlindAcceptance(g, runner, root, exec)
  assert.match(prompt, /withdrawn[^\n]*\n- Dark theme/)
  assert.doesNotMatch(prompt, /dark\.css|\btasks?\b|\bstatus/i)
  assert.equal(r?.report, 'No mismatches')
})

test('only one blind acceptance runs per project; stopping it keeps the previous report', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  await g.setAcceptance(root, { at: new Date().toISOString(), report: 'previous' })
  let signal: AbortSignal | undefined
  let started = 0
  // This reviewer ignores the abort signal on purpose.
  const runner = { audit: async (_p: string, e: { signal: AbortSignal }) => { started++; signal = e.signal; return { childId: 'a', result: new Promise(() => undefined) } } } as unknown as TaskRunner
  assert.equal(g.stopAcceptance(root), false)
  const first = runBlindAcceptance(g, runner, root, exec)
  const rejected = assert.rejects(first, { code: 'ACCEPTANCE_STOPPED' })
  await assert.rejects(runBlindAcceptance(g, runner, root, exec), { code: 'ACCEPTANCE_RUNNING' })
  while (!signal) await settle()
  assert.equal(g.isAcceptanceRunning(root), true)
  assert.equal(g.stopAcceptance(root), true)
  await rejected
  assert.equal(signal.aborted, true)
  assert.equal(started, 1)
  assert.equal(g.isAcceptanceRunning(root), false)
  assert.equal((await g.status(root))?.acceptance?.report, 'previous')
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

test('addTask stores artifacts and acceptance; prompt carries them verbatim and acceptance trimmed', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const f = fakeRunner()
  const t = await launchTask(g, f.runner, root, {
    title: 'with proofs', description: 'd', requirementIds: ['R01'],
    artifacts: ['src/a.ts', 'docs\\guide.md'],
    acceptance: ['  build passes  ', 'tests pass'],
  }, exec)
  assert.deepEqual(t.artifacts, ['src/a.ts', 'docs\\guide.md'])
  assert.deepEqual(t.acceptance, ['build passes', 'tests pass'])
  const stored = (await g.status(root))!.tasks[0]!
  assert.deepEqual(stored.artifacts, ['src/a.ts', 'docs\\guide.md'])
  assert.deepEqual(stored.acceptance, ['build passes', 'tests pass'])
  const prompt = f.calls[0]!.prompt
  for (const line of ['src/a.ts', 'docs\\guide.md', 'build passes', 'tests pass']) {
    assert.ok(prompt.split('\n').includes(line), `prompt should contain exact line ${JSON.stringify(line)}`)
  }
  f.finish({ ok: true, text: 'done' })
  await taskSaved(g)
})

test('addTask without artifacts/acceptance does not write those keys', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  await g.addTask(root, { title: 'plain', description: 'd', requirementIds: ['R01'] })
  const raw = JSON.parse(await readFile(join(root, '.dsh', 'guardian-state.json'), 'utf8')) as { tasks: Record<string, unknown>[] }
  assert.equal('artifacts' in raw.tasks[0]!, false)
  assert.equal('acceptance' in raw.tasks[0]!, false)
})

test('updateTask refuses to change artifacts/acceptance and leaves stored values intact', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const t = await g.addTask(root, {
    title: 't', description: 'd', requirementIds: ['R01'],
    artifacts: ['src/a.ts'], acceptance: ['tests pass'],
  })
  for (const patch of [{ artifacts: ['src/b.ts'] }, { acceptance: ['other'] }]) {
    await assert.rejects(g.updateTask(root, t.id, patch as never), { code: 'INVALID_ARGUMENT' })
  }
  const stored = (await g.status(root))!.tasks[0]!
  assert.deepEqual(stored.artifacts, ['src/a.ts'])
  assert.deepEqual(stored.acceptance, ['tests pass'])
})

test('addTask rejects invalid artifacts/acceptance without creating a task', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  for (const input of [
    { title: 't', description: 'd', requirementIds: ['R01'], artifacts: [] },
    { title: 't', description: 'd', requirementIds: ['R01'], artifacts: ['.DSH/state.json'] },
    { title: 't', description: 'd', requirementIds: ['R01'], acceptance: [' '] },
  ]) {
    await assert.rejects(g.addTask(root, input), { code: 'INVALID_ARGUMENT' })
  }
  assert.equal((await g.status(root))!.tasks.length, 0)
  assert.equal((await g.status(root))!.requirements[0]?.status, 'open')
})

test('updateTask refuses done with a missing artifact and records structured failures', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const task = await g.addTask(root, {
    title: 't', description: 'd', requirementIds: ['R01'], artifacts: ['src/a.ts'],
  })
  const updated = await g.updateTask(root, task.id, { status: 'done', summary: 'finished' })
  assert.equal(updated.status, 'failed')
  assert.equal(updated.summary, 'finished')
  assert.match(updated.error!, /T01/)
  assert.match(updated.error!, /src\/a\.ts/)
  assert.match(updated.error!, /EVIDENCE_MISSING/)
  assert.match(updated.error!, /is missing/)
  assert.equal(updated.evidence?.ok, false)
  assert.deepEqual(updated.evidence?.failures.map((f) => [f.taskId, f.artifact, f.code]), [
    ['T01', 'src/a.ts', 'EVIDENCE_MISSING'],
  ])
  const state = (await g.status(root))!
  assert.equal(state.tasks[0]?.status, 'failed')
  assert.equal(state.tasks[0]?.error, updated.error)
  assert.equal(state.requirements[0]?.status, 'in-progress')
})

test('updateTask records evidence on successful done; plain tasks gain no new fields; acceptance-only succeeds', async () => {
  const g = new RequirementGuardian()

  const withFile = await tmp()
  await g.init(withFile, '1. A')
  await mkdir(join(withFile, 'src'), { recursive: true })
  await writeFile(join(withFile, 'src', 'a.ts'), 'export const a = 1', 'utf8')
  const scoped = await g.addTask(withFile, {
    title: 'scoped', description: 'd', requirementIds: ['R01'],
    artifacts: ['src/a.ts'], acceptance: ['build passes'],
  })
  const done = await g.updateTask(withFile, scoped.id, { status: 'done' })
  assert.equal(done.status, 'done')
  assert.equal(done.evidence?.ok, true)
  assert.deepEqual(done.evidence?.failures, [])
  assert.ok(Number.isFinite(Date.parse(done.evidence!.checkedAt)))
  assert.equal(done.error, undefined)
  const stored = JSON.parse(await readFile(join(withFile, '.dsh', 'guardian-state.json'), 'utf8')) as { tasks: any[] }
  assert.equal(stored.tasks[0].evidence.ok, true)

  const plainRoot = await tmp()
  await g.init(plainRoot, '1. A')
  const plain = await g.addTask(plainRoot, { title: 'plain', description: 'd', requirementIds: ['R01'] })
  const plainDone = await g.updateTask(plainRoot, plain.id, { status: 'done' })
  assert.equal(plainDone.status, 'done')
  assert.equal('evidence' in plainDone, false)
  const plainRaw = JSON.parse(await readFile(join(plainRoot, '.dsh', 'guardian-state.json'), 'utf8')) as { tasks: any[] }
  assert.equal('evidence' in plainRaw.tasks[0], false)

  const acceptanceRoot = await tmp()
  await g.init(acceptanceRoot, '1. A')
  const acceptanceOnly = await g.addTask(acceptanceRoot, {
    title: 'criteria only', description: 'd', requirementIds: ['R01'], acceptance: ['tests pass'],
  })
  const acceptanceDone = await g.updateTask(acceptanceRoot, acceptanceOnly.id, { status: 'done' })
  assert.equal(acceptanceDone.status, 'done')
  assert.equal(acceptanceDone.evidence?.ok, true)
  assert.deepEqual(acceptanceDone.evidence?.failures, [])
})

test('runner completion path goes through the evidence gate and cannot mark done with a missing artifact', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const f = fakeRunner()
  const task = await launchTask(g, f.runner, root, {
    title: 'needs proof', description: 'd', requirementIds: ['R01'], artifacts: ['out/result.txt'],
  }, exec)
  f.finish({ ok: true, text: 'built it' })
  await taskSaved(g)
  let state = (await g.status(root))!
  assert.equal(state.tasks[0]?.status, 'failed')
  assert.equal(state.tasks[0]?.evidence?.ok, false)
  assert.match(state.tasks[0]?.error ?? '', /T01/)
  assert.match(state.tasks[0]?.error ?? '', /out\/result\.txt/)
  assert.match(state.tasks[0]?.error ?? '', /EVIDENCE_MISSING/)
  assert.equal(state.requirements[0]?.status, 'in-progress')

  await mkdir(join(root, 'out'), { recursive: true })
  await writeFile(join(root, 'out', 'result.txt'), 'proof', 'utf8')
  const retried = await g.updateTask(root, task.id, { status: 'done' })
  assert.equal(retried.status, 'done')
  assert.equal(retried.evidence?.ok, true)

  const okTask = await launchTask(g, f.runner, root, {
    title: 'has proof', description: 'd', requirementIds: ['R01'], artifacts: ['out/result.txt'],
  }, exec)
  await mkdir(join(root, 'out'), { recursive: true })
  await writeFile(join(root, 'out', 'result.txt'), 'fresh proof', 'utf8')
  f.finish({ ok: true, text: 'second build' })
  await taskSaved(g)
  state = (await g.status(root))!
  const stored = state.tasks.find((t) => t.id === okTask.id)!
  assert.equal(stored.status, 'done')
  assert.equal(stored.evidence?.ok, true)
})

test('blind acceptance fails on a done task whose artifact was removed, even when reviewer says No mismatches', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  await mkdir(join(root, 'out'), { recursive: true })
  const artifactPath = join(root, 'out', 'proof.txt')
  await writeFile(artifactPath, 'proof', 'utf8')
  const task = await g.addTask(root, {
    title: 'proof', description: 'd', requirementIds: ['R01'], artifacts: ['out/proof.txt'],
  })
  const done = await g.updateTask(root, task.id, { status: 'done' })
  assert.equal(done.status, 'done')
  await rm(artifactPath)

  const f = fakeRunner()
  const result = await runBlindAcceptance(g, f.runner, root, exec)
  assert.equal(result?.evidence?.ok, false)
  assert.deepEqual(result?.evidence?.failures.map((x) => [x.taskId, x.artifact, x.code]), [
    ['T01', 'out/proof.txt', 'EVIDENCE_MISSING'],
  ])
  assert.notEqual(result?.report, 'No mismatches')
  assert.match(result?.report ?? '', /Deterministic evidence check: FAILED/)
  assert.match(result?.report ?? '', /EVIDENCE_MISSING/)
  assert.match(result?.report ?? '', /out\/proof\.txt/)
  assert.match(result?.report ?? '', /T01/)
  assert.match(f.calls[0]!.prompt, /out\/proof\.txt/)
  assert.match(f.calls[0]!.prompt, /EVIDENCE_MISSING/)
  assert.match(f.calls[0]!.prompt, /Deterministic evidence check result: FAILED/)
  assert.doesNotMatch(f.calls[0]!.prompt, /\btask\b|\bstatus\b/i)
  const state = (await g.status(root))!
  assert.deepEqual(state.acceptance?.evidence, result?.evidence)
  assert.equal(state.acceptance?.evidence?.ok, false)
  assert.match(state.acceptance?.report ?? '', /FAILED/)
  assert.equal(state.requirements[0]?.status, 'in-progress')
})

test('blind acceptance includes declared artifacts, criteria and deterministic OK result in the prompt', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  await writeFile(join(root, 'proof.txt'), 'proof', 'utf8')
  const task = await g.addTask(root, {
    title: 'proof', description: 'd', requirementIds: ['R01'],
    artifacts: ['proof.txt'], acceptance: ['build passes'],
  })
  await g.updateTask(root, task.id, { status: 'done' })
  const f = fakeRunner()
  const result = await runBlindAcceptance(g, f.runner, root, exec)
  assert.equal(result?.report, 'No mismatches')
  assert.equal(result?.evidence?.ok, true)
  assert.deepEqual(result?.evidence?.failures, [])
  const prompt = f.calls[0]!.prompt
  assert.ok(prompt.split('\n').includes('    proof.txt'))
  assert.ok(prompt.split('\n').includes('    build passes'))
  assert.match(prompt, /Deterministic evidence check result: OK/)
  assert.doesNotMatch(prompt, /\btask\b|\bstatus\b/i)
  const state = (await g.status(root))!
  assert.equal(state.acceptance?.evidence?.ok, true)
  assert.equal(state.acceptance?.report, 'No mismatches')
  assert.equal(state.requirements[0]?.status, 'in-progress')
})

test('blind acceptance keeps the old acceptance shape for tasks without artifacts, acceptance or evidence', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const task = await g.addTask(root, { title: 'plain', description: 'd', requirementIds: ['R01'] })
  await g.updateTask(root, task.id, { status: 'done' })
  const f = fakeRunner()
  const result = await runBlindAcceptance(g, f.runner, root, exec)
  assert.equal(result?.report, 'No mismatches')
  assert.equal('evidence' in (result ?? {}), false)
  assert.doesNotMatch(f.calls[0]!.prompt, /Deterministic evidence check|Declared artifacts/)
  const raw = JSON.parse(await readFile(join(root, '.dsh', 'guardian-state.json'), 'utf8')) as { acceptance: Record<string, unknown> }
  assert.equal('evidence' in raw.acceptance, false)
  assert.equal(raw.acceptance.report, 'No mismatches')
})

const attemptAt = '2026-03-04T05:06:07.000Z'
const taskAttempt = {
  role: 'task' as const, at: attemptAt, classification: 'quota' as const, fallback: true,
  slot: 'fallback 1', fallbackReason: 'after primary (quota)', provider: 'p', model: 'm', maxTokens: 512,
}
const auditorAttempt = {
  role: 'auditor' as const, at: attemptAt, classification: 'ok' as const, fallback: false,
  slot: 'primary', provider: 'q', model: 'audit',
}

test('updateTask persists a system attempt journal and patches cannot set or change it', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const task = await g.addTask(root, { title: 't', description: 'd', requirementIds: ['R01'] })
  assert.equal(task.attempts, undefined)

  const patched = await g.updateTask(root, task.id, { summary: 'started' }, { createdAt: task.createdAt }, {
    attempts: [taskAttempt],
  })
  assert.deepEqual(patched.attempts, [taskAttempt])
  const stored = (await g.status(root))!.tasks[0]!
  assert.deepEqual(stored.attempts, [taskAttempt])

  await assert.rejects(
    g.updateTask(root, task.id, { attempts: [auditorAttempt] } as never, { createdAt: task.createdAt }),
    { code: 'INVALID_ARGUMENT' },
  )
  const unchanged = (await g.status(root))!.tasks[0]!
  assert.deepEqual(unchanged.attempts, [taskAttempt])
  assert.equal(unchanged.summary, 'started')

  const plain = await g.updateTask(root, task.id, { status: 'done' }, { createdAt: task.createdAt })
  assert.deepEqual(plain.attempts, [taskAttempt])
})

test('updateTask rejects an invalid system attempt journal', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const task = await g.addTask(root, { title: 't', description: 'd', requirementIds: ['R01'] })
  await assert.rejects(
    g.updateTask(root, task.id, { summary: 'x' }, {}, {
      attempts: [{ ...taskAttempt, classification: 'bogus' } as never],
    }),
    { code: 'INVALID_ARGUMENT' },
  )
  assert.equal((await g.status(root))!.tasks[0]!.summary, undefined)
})

test('failTaskStart can persist the failed launch attempt journal', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const task = await g.addTask(root, { title: 't', description: 'd', requirementIds: ['R01'] })
  const failed = await g.failTaskStart(root, task.id, task.createdAt, 'boom', ['R01'], { attempts: [taskAttempt] })
  assert.equal(failed.status, 'failed')
  assert.deepEqual(failed.attempts, [taskAttempt])
  assert.equal((await g.status(root))!.requirements[0]!.status, 'open')
})

test('setAcceptance persists attempts while keeping evidence absent for old-style reports', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  await g.setAcceptance(root, { at: attemptAt, report: 'No mismatches', attempts: [auditorAttempt] })
  const report = (await g.status(root))!.acceptance!
  assert.deepEqual(report.attempts, [auditorAttempt])
  assert.equal('evidence' in report, false)
  await assert.rejects(
    g.setAcceptance(root, { at: attemptAt, report: 'r', attempts: [{ ...auditorAttempt, role: 'x' }] } as never),
    { code: 'INVALID_ARGUMENT' },
  )
})

test('old task and acceptance manifests without attempts load and save without adding the field', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const task = await g.addTask(root, { title: 't', description: 'd', requirementIds: ['R01'] })
  await g.updateTask(root, task.id, { status: 'done' })
  await g.setAcceptance(root, { at: attemptAt, report: 'old report' })
  const rawPath = join(root, '.dsh', 'guardian-state.json')
  const raw = JSON.parse(await readFile(rawPath, 'utf8')) as any
  assert.equal('attempts' in raw.tasks[0], false)
  assert.equal('attempts' in raw.acceptance, false)

  raw.tasks[0].attempts = undefined
  delete raw.tasks[0].attempts
  delete raw.acceptance.attempts
  await writeFile(rawPath, JSON.stringify(raw), 'utf8')
  const loaded = (await g.status(root))!
  assert.equal('attempts' in loaded.tasks[0]!, false)
  assert.equal('attempts' in loaded.acceptance!, false)
  await g.updateTask(root, task.id, { summary: 'still old' })
  const saved = JSON.parse(await readFile(rawPath, 'utf8')) as any
  assert.equal('attempts' in saved.tasks[0], false)
  assert.equal('attempts' in saved.acceptance, false)
})

test('legacy launch and blind acceptance without configured routes record a minimal attempt', async () => {
  const g = new RequirementGuardian(), root = await tmp()
  await g.init(root, '1. A')
  const f = fakeRunner()
  const running = await launchTask(g, f.runner, root, { title: 't', description: 'd', requirementIds: ['R01'] }, exec)
  assert.equal(running.status, 'running')
  f.finish({ ok: true, text: 'done' })
  await taskSaved(g)
  const finished = (await g.status(root))!.tasks[0]!
  assert.equal(finished.status, 'done')
  assert.equal(finished.attempts?.length, 1)
  assert.deepEqual(
    { role: finished.attempts![0]!.role, classification: finished.attempts![0]!.classification, fallback: finished.attempts![0]!.fallback },
    { role: 'task', classification: 'ok', fallback: false },
  )
  assert.equal('provider' in finished.attempts![0]!, false)
  assert.equal('model' in finished.attempts![0]!, false)

  const audit = await runBlindAcceptance(g, f.runner, root, exec)
  assert.equal(audit?.ok, true)
  const acceptance = (await g.status(root))!.acceptance!
  assert.equal(acceptance.attempts?.length, 1)
  assert.equal(acceptance.attempts![0]!.role, 'auditor')
  assert.equal(acceptance.attempts![0]!.classification, 'ok')
  assert.equal(acceptance.attempts![0]!.fallback, false)
  assert.equal('evidence' in acceptance, false)
})
