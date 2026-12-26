import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import {
  AUDITOR_PRESET, AUDITOR_TOOLS, apply, checkAuditorTool, inject,
  type AuditDirs, type AuditToolExec, type AuditorGuardCtx,
} from './auditor.js'
import type { AgentPresetsLike, SubagentsLike, ToolExec } from './dsh.js'
import { createSpawnRunner } from './orchestrator.js'
import type { Task } from './types.js'

async function makeProject() {
  const root = await mkdtemp(join(tmpdir(), 'guardian-audit-'))
  await mkdir(join(root, '.dsh'))
  await mkdir(join(root, 'src'))
  await writeFile(join(root, '.dsh', 'guardian-state.json'), '{"requirements":[]}')
  await writeFile(join(root, 'src', 'a.ts'), 'export const a = 1')
  return root
}

const dirs = (root: string, cwd = root): AuditDirs => ({ root, cwd })
const call = (name: string, args: unknown): AuditToolExec => ({ name, arguments: args })

test('auditor guard allows only read/glob/grep and fails closed without a root', () => {
  assert.deepEqual([...AUDITOR_TOOLS], ['read', 'glob', 'grep'])
  for (const name of ['write', 'edit', 'apply_patch', 'pwsh', 'run_code', 'subagent', 'guardian_update_requirement', 'guardian_blind_accept']) {
    assert.match(checkAuditorTool(call(name, {}), { root: '/proj', cwd: '/proj' }) ?? '', /read-only and may only call read, glob, grep/)
  }
  assert.match(checkAuditorTool(call('read', { file_path: 'a' }), undefined) ?? '', /could not determine the project root/)
})

test('read is confined to the project and cannot open .dsh', async () => {
  const root = await makeProject()
  const outside = await mkdtemp(join(tmpdir(), 'guardian-audit-outside-'))
  await writeFile(join(outside, 'secret.txt'), 'secret')
  assert.equal(checkAuditorTool(call('read', { file_path: 'src/a.ts' }), dirs(root)), undefined)
  assert.equal(checkAuditorTool(call('read', { file_path: join(root, 'src', 'a.ts') }), dirs(root)), undefined)
  assert.equal(checkAuditorTool(call('read', { file_path: 'a.ts' }), dirs(root, join(root, 'src'))), undefined)
  assert.match(checkAuditorTool(call('read', { file_path: '.dsh/guardian-state.json' }), dirs(root)) ?? '', /\.dsh/)
  assert.match(checkAuditorTool(call('read', { file_path: 'src/../.dsh/guardian-state.json' }), dirs(root)) ?? '', /\.dsh/)
  assert.match(checkAuditorTool(call('read', { file_path: join(outside, 'secret.txt') }), dirs(root)) ?? '', /outside the project root/)
  assert.match(checkAuditorTool(call('read', { file_path: relative(root, join(outside, 'secret.txt')) }), dirs(root)) ?? '', /outside the project root/)
  assert.match(checkAuditorTool(call('read', { file_path: '~/.ssh/id_rsa' }), dirs(root)) ?? '', /home-relative/)
  assert.match(checkAuditorTool(call('read', { file_path: '~\\secret.txt' }), dirs(root)) ?? '', /home-relative/)
  assert.match(checkAuditorTool(call('read', { file_path: '.' }), dirs(root)) ?? '', /project root itself/)
})

test('glob may list the project but cannot enter .dsh or parent directories', async () => {
  const root = await makeProject()
  assert.equal(checkAuditorTool(call('glob', { pattern: '**/*.ts' }), dirs(root)), undefined)
  assert.match(checkAuditorTool(call('glob', { pattern: '**/.dsh/**' }), dirs(root)) ?? '', /\.dsh/)
  assert.match(checkAuditorTool(call('glob', { pattern: '../*' }), dirs(root)) ?? '', /parent directories/)
  assert.match(checkAuditorTool(call('glob', { pattern: '**/*', path: '.dsh' }), dirs(root)) ?? '', /\.dsh/)
  assert.equal(checkAuditorTool(call('glob', { pattern: '**/*.ts', path: 'src' }), dirs(root)), undefined)
  assert.match(checkAuditorTool(call('glob', { pattern: '**/*', path: '..' }), dirs(root)) ?? '', /outside the project root/)
})

test('grep requires an in-project path and cannot reach .dsh', async () => {
  const root = await makeProject()
  assert.match(checkAuditorTool(call('grep', { pattern: 'a' }), dirs(root)) ?? '', /must name a path/)
  assert.equal(checkAuditorTool(call('grep', { pattern: 'a', path: 'src' }), dirs(root)), undefined)
  assert.equal(checkAuditorTool(call('grep', { pattern: 'a', path: 'src/a.ts' }), dirs(root)), undefined)
  assert.match(checkAuditorTool(call('grep', { pattern: 'a', path: '.' }), dirs(root)) ?? '', /project root itself/)
  assert.match(checkAuditorTool(call('grep', { pattern: 'a', path: '.dsh' }), dirs(root)) ?? '', /\.dsh/)
  assert.match(checkAuditorTool(call('grep', { pattern: 'a', path: 'src', include: '.dsh/**' }), dirs(root)) ?? '', /include/)
  assert.match(checkAuditorTool(call('grep', { pattern: 'a', path: 'src', include: '../x' }), dirs(root)) ?? '', /include/)
})

test('auditor plugin registers the guard for the agent working directory', async () => {
  const root = await makeProject()
  let registered: ((exec: AuditToolExec) => string | undefined) | undefined
  const presets: AgentPresetsLike = {
    composedPreset: (agentCtx) => (agentCtx as { preset?: string } | undefined)?.preset,
    presetForSession: (session) => (session as { preset?: string }).preset ?? null,
  }
  const ctx: AuditorGuardCtx = {
    tools: { guard: (guard) => ((registered = guard), () => {}) },
    workingDirectory: { get: () => root },
    agentPresets: presets,
    effect: (fn) => fn(),
  }
  assert.deepEqual(inject, ['tools', 'workingDirectory', 'agentPresets'])
  apply(ctx)
  assert.ok(registered)
  const guard = registered
  const exec = (name: string, args: unknown, preset = AUDITOR_PRESET): AuditToolExec => ({
    name, arguments: args, agent: { session: { id: 'audit' }, ctx: { preset } },
  })
  assert.equal(guard(exec('read', { file_path: 'src/a.ts' })), undefined)
  assert.match(guard(exec('read', { file_path: '.dsh/guardian-state.json' })) ?? '', /\.dsh/)
  assert.match(guard(exec('write', { file_path: 'x' })) ?? '', /read-only/)
})

test('guard allows other agents and restricts only the shopfloor-auditor preset', async () => {
  const root = await makeProject()
  let registered: ((exec: AuditToolExec) => string | undefined) | undefined
  const ctx: AuditorGuardCtx = {
    tools: { guard: (guard) => ((registered = guard), () => {}) },
    workingDirectory: { get: () => root },
    agentPresets: {
      composedPreset: (agentCtx) => (agentCtx as { preset?: string } | undefined)?.preset,
      presetForSession: (session) => (session as { preset?: string }).preset ?? null,
    },
    effect: (fn) => fn(),
  }
  apply(ctx)
  const guard = registered!
  const withPreset = (live: string | undefined, stored?: string, name = 'write'): AuditToolExec => ({
    name,
    arguments: { file_path: 'x' },
    agent: {
      session: { id: 's', ...(stored === undefined ? {} : { preset: stored }) } as AuditToolExec['agent'] extends infer A
        ? A extends { session: infer S } ? S : never : never,
      ...(live === undefined ? {} : { ctx: { preset: live } }),
    },
  })
  for (const tool of ['write', 'edit', 'apply_patch', 'pwsh', 'run_code', 'guardian_add_task']) {
    assert.equal(guard(withPreset('standard', 'standard', tool)), undefined)
    assert.match(guard(withPreset(AUDITOR_PRESET, AUDITOR_PRESET, tool)) ?? '', /read-only/)
  }
  assert.equal(guard(withPreset('standard', 'standard', 'read')), undefined)
  // The live composition wins over a stale stored selection.
  assert.equal(guard(withPreset('standard', AUDITOR_PRESET)), undefined)
  // Without a live context the recorded session preset is the fallback.
  assert.match(guard(withPreset(undefined, AUDITOR_PRESET)) ?? '', /read-only/)
  // Unknown identity is not positively the auditor: leave other agents alone.
  assert.equal(guard({ name: 'write', arguments: {} }), undefined)
})

test('blind acceptance requests the shopfloor-auditor preset and task runs do not', async () => {
  const specs: Array<{ agentPreset?: string; cwd?: string; prompt?: unknown }> = []
  const subagents: SubagentsLike = {
    async startActivation(spec) {
      specs.push(spec as (typeof specs)[number])
      return { childId: 'child-1', result: Promise.resolve({ output: [{ type: 'text', text: 'No mismatches' }], stopReason: 'completed' }) }
    },
  }
  const runner = createSpawnRunner(subagents)
  const exec: ToolExec = { agent: { session: { id: 's' } }, signal: new AbortController().signal }
  const cwd = '/work/proj'
  await runner.audit('audit prompt', exec, cwd)
  assert.equal(specs[0]?.agentPreset, AUDITOR_PRESET)
  assert.equal(specs[0]?.cwd, cwd)
  assert.deepEqual(specs[0]?.prompt, [{ type: 'text', text: 'audit prompt' }])
  await runner.run({ id: 'T01', title: 'task' } as Task, 'task prompt', exec, cwd)
  assert.equal(specs[1]?.agentPreset, undefined)
  assert.equal(specs[1]?.cwd, cwd)
})

test('per-role model configuration is sent as agentOptions only to the matching role', async () => {
  const specs: Array<{ agentPreset?: string; agentOptions?: unknown }> = []
  const subagents: SubagentsLike = {
    async startActivation(spec) {
      specs.push(spec as (typeof specs)[number])
      return { childId: 'child-1', result: Promise.resolve({ output: [{ type: 'text', text: 'ok' }], stopReason: 'completed' }) }
    },
  }
  const runner = createSpawnRunner(subagents, {
    task: { provider: 'our-free-model', model: 'task-model' },
    auditor: { provider: 'modlens-our-free-model', model: 'z-ai/glm-5.3:free', maxTokens: 4096 },
  })
  const exec: ToolExec = { agent: { session: { id: 's' } }, signal: new AbortController().signal }
  await runner.run({ id: 'T01', title: 'task' } as Task, 'task prompt', exec)
  await runner.audit('audit prompt', exec)
  assert.deepEqual(specs[0]?.agentOptions, { provider: 'our-free-model', model: 'task-model' })
  assert.deepEqual(specs[1]?.agentOptions, {
    provider: 'modlens-our-free-model', model: 'z-ai/glm-5.3:free', maxTokens: 4096,
  })
})

test('legacy subagent services receive the nested 0.2.2 activation request', async () => {
  let legacySpec: { request?: { agentPreset?: string; cwd?: string; prompt?: unknown } } | undefined
  const subagents: SubagentsLike = {
    waitForChildren: async () => false,
    async startActivation(spec: any) {
      legacySpec = spec
      return { childId: 'child-legacy', result: Promise.resolve({ output: [{ type: 'text', text: 'ok' }], stopReason: 'completed' }) }
    },
  }
  const runner = createSpawnRunner(subagents)
  const exec: ToolExec = { agent: { session: { id: 's' } }, signal: new AbortController().signal }
  await runner.run({ id: 'T01', title: 'task' } as Task, 'legacy prompt', exec, '/work/proj')
  assert.equal(legacySpec?.request?.cwd, '/work/proj')
  assert.deepEqual(legacySpec?.request?.prompt, [{ type: 'text', text: 'legacy prompt' }])
  assert.equal((legacySpec as { prompt?: unknown } | undefined)?.prompt, undefined)
})

test('auditor keeps the shopfloor-auditor preset when taskTools are configured', async () => {
  const specs: Array<{ agentPreset?: string }> = []
  const subagents: SubagentsLike = {
    async startActivation(spec) {
      specs.push(spec as { agentPreset?: string })
      return { childId: 'audit-1', result: Promise.resolve({ output: [{ type: 'text', text: 'No mismatches' }], stopReason: 'completed' }) }
    },
  }
  const runner = createSpawnRunner(subagents, {}, undefined, { taskTools: { allow: ['read'] } })
  const exec: ToolExec = { agent: { session: { id: 's' } }, signal: new AbortController().signal }
  await (await runner.audit('audit prompt', exec, '/proj')).result
  assert.equal(specs.length, 1)
  assert.equal(specs[0]?.agentPreset, AUDITOR_PRESET)
})

test('package and patch declare the restricted shopfloor-auditor preset and guard export', async () => {
  const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { name: string; exports: Record<string, string> }
  assert.equal(pkg.name, '@mraibo/dsh-shopfloor')
  assert.match(patch, /id:\s+preset-shopfloor-auditor[\s\S]*?name:\s+'@deepseek-ai\/dsh-agent-preset'/)
  assert.match(patch, /id:\s+shopfloor-auditor\s*\n/)
  assert.ok(patch.includes("name: '@mraibo/dsh-shopfloor/auditor'"))
  assert.match(patch, /read:\s+true/)
  assert.match(patch, /readImage:\s+false/)
  assert.match(patch, /write:\s+false/)
  assert.match(patch, /edit:\s+false/)
  assert.match(patch, /applyPatch:\s+false/)
  assert.match(patch, /sampleOverCapGlobResults:\s+false/)
  assert.equal(pkg.exports['./auditor'], './lib/auditor.js')
  assert.equal(pkg.exports['./task-tool-guard'], './lib/task-guard.js')
})
