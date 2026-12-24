import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AUDITOR_PRESET } from './auditor.js'
import type {
  AgentPresetDefinitionLike, AgentPresetsRegistryLike, SubagentActivationLike, SubagentsLike, ToolExec,
} from './dsh.js'
import {
  SubagentLaunchError, TASK_GUARD_PLUGIN_ID, TASK_GUARD_PLUGIN_NAME, checkTaskTool, classifySubagentError,
  createActiveTaskChildren, createSpawnRunner, isRetryableSubagentError, taskGuardPresetId,
  launchTask, launchTasks, runBlindAcceptance, type RunResult, type TaskRunner,
} from './orchestrator.js'
import { RequirementGuardian } from './service.js'
import type { Task } from './types.js'

type ActivationSpec = {
  provider?: string
  label?: string
  delivery?: string
  prompt?: unknown
  parent?: unknown
  cwd?: string
  agentPreset?: string
  agentOptions?: unknown
  maxDepth?: number
  request?: {
    prompt?: unknown
    parent?: unknown
    cwd?: string
    agentPreset?: string
    agentOptions?: unknown
    maxDepth?: number
  }
}

const task = { id: 'T01', title: 'task' } as Task
const exec = (signal: AbortSignal = new AbortController().signal): ToolExec => ({
  agent: { session: { id: 's1' } }, signal,
})
const execWithPreset = (preset: string): ToolExec => ({
  agent: { session: { id: 's1' }, ctx: { preset } },
  signal: new AbortController().signal,
})
const completed = (text: string, childId = 'child-1'): SubagentActivationLike => ({
  childId,
  result: Promise.resolve({ output: [{ type: 'text', text }], stopReason: 'completed' }),
})
const settle = () => new Promise((resolve) => setTimeout(resolve, 150))
async function waitForTask(
  guardian: RequirementGuardian,
  root: string,
  title: string,
  predicate: (task: Task) => boolean,
  timeoutMs = 15_000,
): Promise<Task> {
  const started = Date.now()
  for (;;) {
    const found = (await guardian.status(root))?.tasks.find((item) => item.title === title)
    if (found && predicate(found)) return found
    if (Date.now() - started > timeoutMs) assert.fail(`timed out waiting for task "${title}"`)
    // Windows refuses to replace a file while it is being read, so do not read in a tight loop.
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

function makePresetRegistry(options: {
  baseId?: string
  plugins?: unknown[]
  composedPreset?: AgentPresetsRegistryLike['composedPreset']
  register?: (
    definition: AgentPresetDefinitionLike,
    definitions: Map<string, { config?: AgentPresetDefinitionLike }>,
  ) => Promise<() => Promise<void> | void>
} = {}) {
  const baseId = options.baseId ?? 'standard'
  const plugins = options.plugins ?? [
    { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: 'base persona' } },
    { id: 'fs', name: '@deepseek-ai/dsh-tool-fs', config: { read: true, write: false } },
  ]
  const baseDefinition: AgentPresetDefinitionLike = {
    id: baseId, name: 'Standard', description: 'Base preset', order: 10, plugins,
  }
  const definitions = new Map<string, { config?: AgentPresetDefinitionLike }>([
    [baseId, { config: baseDefinition }],
  ])
  const registrations: AgentPresetDefinitionLike[] = []
  const registry: AgentPresetsRegistryLike = {
    composedPreset: options.composedPreset
      ?? ((agentCtx) => (agentCtx as { preset?: string } | undefined)?.preset ?? baseId),
    definitions,
    register: async (definition) => {
      registrations.push(definition)
      if (options.register) return options.register(definition, definitions)
      definitions.set(definition.id, { config: definition })
      return async () => { definitions.delete(definition.id) }
    },
  }
  return { registry, definitions, baseDefinition, basePlugins: plugins, registrations }
}

async function makeGuardian(text = '1. A\n2. B') {
  const guardian = new RequirementGuardian()
  const root = await mkdtemp(join(tmpdir(), 'guardian-orch-'))
  await guardian.init(root, text)
  return { guardian, root }
}

test('classifySubagentError maps provider failures to retryable and permanent classes', () => {
  assert.equal(classifySubagentError({ status: 429, message: 'slow down' }), 'quota')
  assert.equal(classifySubagentError({ statusCode: '429', message: 'TOO MANY REQUESTS' }), 'quota')
  assert.equal(classifySubagentError(new Error('HTTP 429: Too Many Requests')), 'quota')
  assert.equal(classifySubagentError(new Error('rate limit exceeded')), 'quota')
  assert.equal(classifySubagentError({ status: 502, message: 'bad gateway' }), 'transient')
  assert.equal(classifySubagentError({ status: 503, message: 'upstream down' }), 'transient')
  assert.equal(classifySubagentError(new Error('HTTP 500 Internal Server Error')), 'transient')
  assert.equal(classifySubagentError(Object.assign(new Error('read failed'), { code: 'ETIMEDOUT' })), 'transient')
  assert.equal(classifySubagentError(new Error('request timed out')), 'transient')
  assert.equal(classifySubagentError(new Error('provider overloaded')), 'transient')
  assert.equal(classifySubagentError(new Error('socket hang up')), 'transient')
  assert.equal(classifySubagentError(Object.assign(new Error('unsupported reasoningEffort "xhigh"'), { status: 400 })), 'effort')
  assert.equal(classifySubagentError(new Error('The model does not support reasoning effort high')), 'effort')
  assert.equal(classifySubagentError(Object.assign(new Error('model_not_found'), { status: 404 })), 'model-unavailable')
  assert.equal(classifySubagentError(new Error('model gpt-x not found')), 'model-unavailable')
  assert.equal(classifySubagentError({ status: 401, message: 'unauthorized' }), 'permanent')
  assert.equal(classifySubagentError({ status: 403, message: 'forbidden' }), 'permanent')
  assert.equal(classifySubagentError({ status: 400, message: 'invalid request' }), 'permanent')
  assert.equal(classifySubagentError({ status: 404, message: 'route not found' }), 'permanent')
  assert.equal(classifySubagentError(Object.assign(new Error('stop'), { name: 'AbortError' })), 'cancelled')
  assert.equal(classifySubagentError(new Error('This operation was aborted')), 'cancelled')
  assert.equal(classifySubagentError(new Error('request cancelled by user')), 'cancelled')
  assert.equal(classifySubagentError(new Error('unexpected failure')), 'unknown')
  assert.equal(classifySubagentError({ cause: { response: { status: 429 } }, message: 'wrapped' }), 'quota')
  assert.equal(classifySubagentError('HTTP 503 Service Unavailable'), 'transient')

  for (const retryable of ['quota', 'transient', 'effort', 'model-unavailable'] as const) {
    assert.equal(isRetryableSubagentError(retryable), true, retryable)
  }
  for (const stop of ['permanent', 'cancelled', 'unknown'] as const) {
    assert.equal(isRetryableSubagentError(stop), false, stop)
  }
})

test('createSpawnRunner sends only AgentOptions in flat and legacy activation shapes', async () => {
  const flatSpecs: ActivationSpec[] = []
  const flat: SubagentsLike = {
    async startActivation(spec) {
      flatSpecs.push(spec as unknown as ActivationSpec)
      return completed('ok')
    },
  }
  const models = {
    task: {
      provider: 'p', model: 'm', reasoningEffort: 'high', maxTokens: 100,
      fallbacks: [{ model: 'm2', reasoningEffort: 'low' }],
      effortLadder: ['high', 'medium'],
    },
  }
  const runner = createSpawnRunner(flat, models)
  const handle = await runner.run(task, 'prompt', exec(), '/work')
  assert.equal(flatSpecs.length, 1)
  assert.deepEqual(flatSpecs[0]?.agentOptions, { provider: 'p', model: 'm', reasoningEffort: 'high', maxTokens: 100 })
  assert.equal('request' in (flatSpecs[0] as object), false)
  assert.equal(flatSpecs[0]?.cwd, '/work')
  assert.deepEqual(handle.route, { provider: 'p', model: 'm', reasoningEffort: 'high', maxTokens: 100 })
  assert.equal(handle.fallbackReason, undefined)
  const result = await handle.result
  assert.deepEqual(result.route, { provider: 'p', model: 'm', reasoningEffort: 'high', maxTokens: 100 })
  assert.equal(result.fallbackReason, undefined)
  assert.equal(result.classification, undefined)

  const legacySpecs: ActivationSpec[] = []
  let legacyCalls = 0
  const legacy: SubagentsLike = {
    waitForChildren: async () => false,
    async startActivation(spec: any) {
      legacySpecs.push(spec as ActivationSpec)
      legacyCalls++
      if (legacyCalls === 1) throw Object.assign(new Error('overloaded'), { status: 503 })
      return completed('legacy ok', 'child-legacy')
    },
  }
  const legacyRunner = createSpawnRunner(legacy, {
    auditor: { provider: 'q', model: 'audit-model', effortLadder: ['high', 'low'] },
  })
  const legacyHandle = await legacyRunner.audit('audit prompt', exec(), '/proj')
  assert.equal(legacySpecs.length, 2)
  assert.deepEqual(legacySpecs[0]?.request?.agentOptions, { provider: 'q', model: 'audit-model', reasoningEffort: 'high' })
  assert.deepEqual(legacySpecs[1]?.request?.agentOptions, { provider: 'q', model: 'audit-model', reasoningEffort: 'low' })
  assert.equal(legacySpecs[0]?.request?.agentPreset, AUDITOR_PRESET)
  assert.equal(legacySpecs[0]?.request?.cwd, '/proj')
  assert.equal(legacySpecs[0]?.agentOptions, undefined)
  assert.equal(legacySpecs[1]?.agentOptions, undefined)
  assert.deepEqual(legacyHandle.route, { provider: 'q', model: 'audit-model', reasoningEffort: 'low' })
  assert.equal(legacyHandle.fallbackReason, 'after primary (transient)')
})

test('flat task activation passes maxDepth=1 and taskAgentPreset while legacy and auditor do not get maxDepth', async () => {
  const flatSpecs: ActivationSpec[] = []
  const flat: SubagentsLike = {
    async startActivation(spec) {
      flatSpecs.push(spec as unknown as ActivationSpec)
      return completed('ok')
    },
  }
  const runner = createSpawnRunner(flat, {}, undefined, { maxTaskDepth: 1, taskAgentPreset: 'task-preset' })
  await runner.run(task, 'prompt', exec(), '/work')
  assert.equal(flatSpecs[0]?.maxDepth, 1)
  assert.equal(flatSpecs[0]?.agentPreset, 'task-preset')
  assert.equal(flatSpecs[0]?.cwd, '/work')
  await runner.audit('audit', exec(), '/work')
  assert.equal(flatSpecs[1]?.maxDepth, undefined)
  assert.equal(flatSpecs[1]?.agentPreset, AUDITOR_PRESET)

  const defaultSpecs: ActivationSpec[] = []
  const defaults: SubagentsLike = {
    async startActivation(spec) {
      defaultSpecs.push(spec as unknown as ActivationSpec)
      return completed('ok')
    },
  }
  const defaultRunner = createSpawnRunner(defaults)
  await defaultRunner.run(task, 'prompt', exec())
  assert.equal(defaultSpecs[0]?.maxDepth, 1)
  assert.equal(defaultSpecs[0]?.agentPreset, undefined)

  const legacySpecs: Array<{ maxDepth?: number; request?: ActivationSpec['request'] }> = []
  const legacy: SubagentsLike = {
    waitForChildren: async () => false,
    async startActivation(spec: any) {
      legacySpecs.push(spec as (typeof legacySpecs)[number])
      return completed('legacy ok', 'child-legacy')
    },
  }
  const legacyRunner = createSpawnRunner(legacy, {}, undefined, {
    maxTaskDepth: 1, taskAgentPreset: 'task-preset',
  })
  await legacyRunner.run(task, 'prompt', exec(), '/work')
  assert.equal('maxDepth' in (legacySpecs[0] ?? {}), false)
  assert.equal(legacySpecs[0]?.request !== undefined && 'maxDepth' in legacySpecs[0].request, false)
  assert.equal(legacySpecs[0]?.request?.agentPreset, 'task-preset')
  await legacyRunner.audit('audit', exec(), '/work')
  assert.equal(legacySpecs[1]?.request !== undefined && 'maxDepth' in legacySpecs[1].request, false)
  assert.equal(legacySpecs[1]?.request?.agentPreset, AUDITOR_PRESET)
})

test('stopping a review disposes the running reviewer; a finished review and a running task are left alone', async () => {
  const start = (settle: boolean) => {
    const disposed: string[] = []
    const subagents: SubagentsLike = {
      async startActivation(spec) {
        const childId = spec.delivery === 'caller' ? 'reviewer' : 'worker'
        return {
          childId,
          result: settle ? (await completed('ok')).result : new Promise(() => undefined),
          dispose: async () => { disposed.push(childId) },
        }
      },
    }
    const stop = new AbortController()
    return { runner: createSpawnRunner(subagents), stop, disposed, exec: { ...exec(), signal: stop.signal } }
  }

  const running = start(false)
  await running.runner.audit('audit', running.exec)
  await running.runner.run(task, 'prompt', running.exec)
  assert.deepEqual(running.disposed, [])
  running.stop.abort()
  assert.deepEqual(running.disposed, ['reviewer'])

  const finished = start(true)
  await (await finished.runner.audit('audit', finished.exec)).result
  finished.stop.abort()
  assert.deepEqual(finished.disposed, [])
})

test('a stop that arrives while the reviewer is starting still disposes it', async () => {
  const stop = new AbortController()
  const messages: string[] = []
  let disposed = 0
  const subagents: SubagentsLike = {
    async startActivation() {
      stop.abort()
      return {
        childId: 'reviewer',
        result: new Promise(() => undefined),
        dispose: async () => { disposed++; throw new Error('teardown failed') },
      }
    },
  }
  await createSpawnRunner(subagents, {}, (message) => messages.push(message)).audit('audit', { ...exec(), signal: stop.signal })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(disposed, 1)
  assert.match(messages.join('\n'), /could not stop the auditor subagent: teardown failed/)
})

test('task tool guard applies only to active task children and is cleared when the result settles', async () => {
  const children = createActiveTaskChildren()
  let release!: (value: { output: Array<{ type: string; text: string }>; stopReason: string }) => void
  let calls = 0
  const subagents: SubagentsLike = {
    async startActivation() {
      calls++
      if (calls === 1) {
        return { childId: 'task-child', result: new Promise((resolve) => { release = resolve }) }
      }
      return completed('No mismatches', 'audit-child')
    },
  }
  const runner = createSpawnRunner(
    subagents, {}, undefined,
    { taskTools: { allow: ['read', 'grep'], deny: ['write'] } }, children, makePresetRegistry().registry,
  )
  const policy = { allow: ['read', 'grep', 'glob', 'write'], deny: ['write'] }
  const handle = await runner.run(task, 'prompt', exec())
  const taskChild = { session: { id: 'task-child' } }
  assert.equal(children.has('task-child'), true)
  assert.equal(checkTaskTool({ name: 'read', agent: taskChild }, policy, children), undefined)
  assert.match(
    checkTaskTool({ name: 'write', agent: taskChild }, policy, children) ?? '',
    /denied for Schopfloor task subagents/,
  )
  assert.match(
    checkTaskTool({ name: 'pwsh', agent: taskChild }, policy, children) ?? '',
    /not allowed for this Schopfloor task subagent/,
  )
  // Parent and unknown agents are untouched.
  assert.equal(checkTaskTool({ name: 'pwsh', agent: { session: { id: 'parent' } } }, policy, children), undefined)
  assert.equal(checkTaskTool({ name: 'pwsh' }, policy, children), undefined)
  // Auditor children are never tracked as task children.
  const auditHandle = await runner.audit('audit', exec())
  assert.equal(children.has('audit-child'), false)
  assert.equal(checkTaskTool({ name: 'pwsh', agent: { session: { id: 'audit-child' } } }, policy, children), undefined)
  release({ output: [{ type: 'text', text: 'done' }], stopReason: 'completed' })
  assert.equal((await handle.result).ok, true)
  assert.equal(children.has('task-child'), false)
  assert.equal(checkTaskTool({ name: 'write', agent: taskChild }, policy, children), undefined)
  assert.equal((await auditHandle.result).ok, true)
})

test('an activation failure does not register a task child for the tool guard', async () => {
  const children = createActiveTaskChildren()
  let calls = 0
  const subagents: SubagentsLike = {
    async startActivation() {
      calls++
      if (calls === 1) throw Object.assign(new Error('rate limited'), { status: 429 })
      return completed('recovered', 'child-2')
    },
  }
  const runner = createSpawnRunner(subagents, {
    task: { provider: 'p', model: 'm', effortLadder: ['high', 'low'], fallbacks: [{ model: 'm2' }] },
  }, undefined, { taskTools: { deny: ['write'] } }, children, makePresetRegistry().registry)
  const handle = await runner.run(task, 'prompt', exec())
  assert.equal(handle.childId, 'child-2')
  assert.equal(children.has('child-1'), false)
  assert.equal(children.has('child-2'), true)
  await handle.result
  assert.equal(children.has('child-2'), false)
})

test('task tool policy is enforced through a cloned dynamic agent preset and reused on later launches', async () => {
  const specs: ActivationSpec[] = []
  const subagents: SubagentsLike = {
    async startActivation(spec) {
      specs.push(spec as unknown as ActivationSpec)
      return completed('ok')
    },
  }
  const mock = makePresetRegistry()
  const policy = { allow: ['read', 'grep'], deny: ['write'] }
  const runner = createSpawnRunner(subagents, {}, undefined, { taskTools: policy }, undefined, mock.registry)
  const handle = await runner.run(task, 'prompt', execWithPreset('standard'))
  await handle.result
  const expectedId = taskGuardPresetId('standard', policy)
  assert.match(expectedId, /^schopfloor-task-[0-9a-f]{16}$/)
  assert.equal(specs.length, 1)
  assert.equal(specs[0]?.agentPreset, expectedId)
  assert.equal(mock.registrations.length, 1)
  const definition = mock.registrations[0]!
  assert.equal(definition.id, expectedId)
  assert.equal(definition.name, 'Standard')
  assert.equal(definition.description, 'Base preset')
  assert.equal(definition.order, 10)
  assert.equal(definition.plugins.length, mock.basePlugins.length + 1)
  assert.deepEqual(definition.plugins.slice(0, -1), mock.basePlugins)
  assert.deepEqual(definition.plugins[definition.plugins.length - 1], {
    id: TASK_GUARD_PLUGIN_ID,
    name: TASK_GUARD_PLUGIN_NAME,
    config: { allow: ['read', 'grep'], deny: ['write'] },
  })
  // Neither the base definition nor its plugin list is mutated.
  assert.notEqual(definition, mock.baseDefinition)
  assert.notEqual(definition.plugins, mock.baseDefinition.plugins)
  assert.equal(mock.baseDefinition.id, 'standard')
  assert.equal(mock.baseDefinition.plugins.length, mock.basePlugins.length)
  assert.equal(
    (mock.baseDefinition.plugins as Array<{ id?: string }>).some((plugin) => plugin.id === TASK_GUARD_PLUGIN_ID),
    false,
  )
  // A second launch reuses the registered dynamic preset without registering again.
  const second = await runner.run(task, 'prompt again', execWithPreset('standard'))
  await second.result
  assert.equal(specs.length, 2)
  assert.equal(specs[1]?.agentPreset, expectedId)
  assert.equal(mock.registrations.length, 1)
})

test('dynamic task preset uses taskAgentPreset as base and replaces a previous guard row', async () => {
  const specs: ActivationSpec[] = []
  const subagents: SubagentsLike = {
    async startActivation(spec) {
      specs.push(spec as unknown as ActivationSpec)
      return completed('ok')
    },
  }
  const persona = { id: 'persona', name: '@deepseek-ai/dsh-persona' }
  const oldGuard = { id: TASK_GUARD_PLUGIN_ID, name: 'old/guard', config: { allow: ['pwsh'] } }
  const fsTool = { id: 'fs', name: '@deepseek-ai/dsh-tool-fs' }
  const plugins = [persona, oldGuard, fsTool]
  const mock = makePresetRegistry()
  const customDefinition: AgentPresetDefinitionLike = { id: 'custom', name: 'Custom', plugins }
  mock.definitions.set('custom', { config: customDefinition })
  const policy = { deny: ['pwsh'] }
  const runner = createSpawnRunner(
    subagents, {}, undefined, { taskAgentPreset: 'custom', taskTools: policy }, undefined, mock.registry,
  )
  const handle = await runner.run(task, 'prompt', execWithPreset('standard'))
  await handle.result
  const expectedId = taskGuardPresetId('custom', policy)
  assert.equal(specs[0]?.agentPreset, expectedId)
  assert.equal(mock.registrations.length, 1)
  const definition = mock.registrations[0]!
  assert.equal(definition.id, expectedId)
  assert.equal(definition.name, 'Custom')
  assert.deepEqual(definition.plugins, [
    persona,
    fsTool,
    { id: TASK_GUARD_PLUGIN_ID, name: TASK_GUARD_PLUGIN_NAME, config: { deny: ['pwsh'] } },
  ])
  assert.equal(plugins.length, 3)
  assert.equal((plugins as Array<{ id?: string }>)[1], oldGuard)
  assert.equal(oldGuard.config.allow[0], 'pwsh')
})

test('runner caches dynamic preset registration when the registry does not add the definition itself', async () => {
  const specs: ActivationSpec[] = []
  const subagents: SubagentsLike = {
    async startActivation(spec) {
      specs.push(spec as unknown as ActivationSpec)
      return completed('ok')
    },
  }
  const mock = makePresetRegistry()
  mock.registry.register = async (definition) => {
    mock.registrations.push(definition)
    return async () => {}
  }
  const runner = createSpawnRunner(
    subagents, {}, undefined, { taskTools: { allow: ['read'] } }, undefined, mock.registry,
  )
  await (await runner.run(task, 'one', execWithPreset('standard'))).result
  await (await runner.run(task, 'two', execWithPreset('standard'))).result
  assert.equal(mock.registrations.length, 1)
  assert.equal(specs.length, 2)
  assert.equal(specs[0]?.agentPreset, specs[1]?.agentPreset)
})

test('task tool policy fails closed before activation without a usable preset registry, definition or register', async () => {
  const policy = { allow: ['read'] }
  const expectNoActivation = async (
    label: string,
    buildRunner: (subagents: SubagentsLike) => TaskRunner,
    pattern: RegExp,
  ): Promise<void> => {
    let calls = 0
    const subagents: SubagentsLike = {
      async startActivation() {
        calls++
        return completed('must not run')
      },
    }
    const runner = buildRunner(subagents)
    await assert.rejects(runner.run(task, 'prompt', execWithPreset('standard')), pattern, label)
    assert.equal(calls, 0, `${label}: startActivation must not be called`)
  }
  await expectNoActivation(
    'missing agentPresets service',
    (subagents) => createSpawnRunner(subagents, {}, undefined, { taskTools: policy }),
    /requires the DSH agentPresets service/,
  )
  {
    const mock = makePresetRegistry()
    delete mock.registry.composedPreset
    await expectNoActivation(
      'missing composedPreset',
      (subagents) => createSpawnRunner(subagents, {}, undefined, { taskTools: policy }, undefined, mock.registry),
      /requires limits\.taskAgentPreset or a parent agent bound to a composed agent preset/,
    )
  }
  {
    const mock = makePresetRegistry({ composedPreset: () => undefined })
    await expectNoActivation(
      'unbound parent agent',
      (subagents) => createSpawnRunner(subagents, {}, undefined, { taskTools: policy }, undefined, mock.registry),
      /requires limits\.taskAgentPreset or a parent agent bound to a composed agent preset/,
    )
  }
  {
    const mock = makePresetRegistry({ composedPreset: () => { throw new Error('composition unavailable') } })
    await expectNoActivation(
      'composedPreset throws',
      (subagents) => createSpawnRunner(subagents, {}, undefined, { taskTools: policy }, undefined, mock.registry),
      /could not resolve the parent agent preset: composition unavailable/,
    )
  }
  {
    const mock = makePresetRegistry()
    await expectNoActivation(
      'missing base definition',
      (subagents) => createSpawnRunner(
        subagents, {}, undefined, { taskAgentPreset: 'missing', taskTools: policy }, undefined, mock.registry,
      ),
      /could not read the plugins of base agent preset "missing"/,
    )
  }
  {
    const mock = makePresetRegistry()
    mock.baseDefinition.plugins = 'not-an-array' as unknown as unknown[]
    await expectNoActivation(
      'non-array plugins',
      (subagents) => createSpawnRunner(subagents, {}, undefined, { taskTools: policy }, undefined, mock.registry),
      /could not read the plugins of base agent preset "standard"/,
    )
  }
  {
    const mock = makePresetRegistry()
    delete mock.registry.register
    await expectNoActivation(
      'missing register',
      (subagents) => createSpawnRunner(subagents, {}, undefined, { taskTools: policy }, undefined, mock.registry),
      /requires agentPresets\.register/,
    )
  }
  {
    const mock = makePresetRegistry()
    mock.registry.register = async () => { throw new Error('mount failed') }
    await expectNoActivation(
      'register failure',
      (subagents) => createSpawnRunner(subagents, {}, undefined, { taskTools: policy }, undefined, mock.registry),
      /failed to register dynamic task preset "schopfloor-task-[0-9a-f]{16}": mount failed/,
    )
    assert.equal(mock.definitions.has(taskGuardPresetId('standard', policy)), false)
  }
})

test('auditor keeps schopfloor-auditor with taskTools while task launches fail closed without agentPresets', async () => {
  const specs: ActivationSpec[] = []
  const subagents: SubagentsLike = {
    async startActivation(spec) {
      specs.push(spec as unknown as ActivationSpec)
      return completed('No mismatches')
    },
  }
  const runner = createSpawnRunner(subagents, {}, undefined, { taskTools: { allow: ['read'] } })
  const audit = await runner.audit('audit', execWithPreset('standard'))
  await audit.result
  assert.equal(specs.length, 1)
  assert.equal(specs[0]?.agentPreset, AUDITOR_PRESET)
  await assert.rejects(runner.run(task, 'prompt', execWithPreset('standard')), /requires the DSH agentPresets service/)
  assert.equal(specs.length, 1)
})

test('legacy DSH 0.2.2 task launches fail closed when limits.taskTools is configured', async () => {
  let calls = 0
  const legacy: SubagentsLike = {
    waitForChildren: async () => false,
    async startActivation() {
      calls++
      return completed('should not start')
    },
  }
  const runner = createSpawnRunner(legacy, {}, undefined, { taskTools: { allow: ['read'] } })
  await assert.rejects(
    runner.run(task, 'prompt', execWithPreset('standard')),
    /requires the DSH agentPresets service/,
  )
  assert.equal(calls, 0)
})

test('without taskTools the runner preserves previous preset behavior even with agentPresets available', async () => {
  const specs: ActivationSpec[] = []
  const subagents: SubagentsLike = {
    async startActivation(spec) {
      specs.push(spec as unknown as ActivationSpec)
      return completed('ok')
    },
  }
  const mock = makePresetRegistry()
  const plain = createSpawnRunner(subagents, {}, undefined, undefined, undefined, mock.registry)
  await (await plain.run(task, 'plain', execWithPreset('standard'))).result
  assert.equal(specs[0]?.agentPreset, undefined)
  const configured = createSpawnRunner(
    subagents, {}, undefined, { taskAgentPreset: 'custom' }, undefined, mock.registry,
  )
  await (await configured.run(task, 'configured', execWithPreset('standard'))).result
  assert.equal(specs[1]?.agentPreset, 'custom')
  assert.equal(mock.registrations.length, 0)
})

test('activation quota error moves to the next effort step and records route, reason and safe logs', async () => {
  const specs: ActivationSpec[] = []
  const subagents: SubagentsLike = {
    async startActivation(spec) {
      specs.push(spec as unknown as ActivationSpec)
      if (specs.length === 1) {
        throw Object.assign(new Error('rate limited Authorization: Bearer SECRET-TOKEN'), { status: 429 })
      }
      return completed('recovered', 'child-2')
    },
  }
  const logs: string[] = []
  const runner = createSpawnRunner(subagents, {
    task: {
      provider: 'p', model: 'm1', reasoningEffort: 'high',
      effortLadder: ['high', 'medium', 'low'],
      fallbacks: [{ model: 'm2' }],
    },
  }, (message) => logs.push(message))
  const handle = await runner.run(task, 'prompt', exec())
  assert.equal(specs.length, 2)
  assert.deepEqual(specs[0]?.agentOptions, { provider: 'p', model: 'm1', reasoningEffort: 'high' })
  assert.deepEqual(specs[1]?.agentOptions, { provider: 'p', model: 'm1', reasoningEffort: 'medium' })
  assert.deepEqual(handle.route, { provider: 'p', model: 'm1', reasoningEffort: 'medium' })
  assert.match(handle.fallbackReason ?? '', /after primary \(quota\)/)
  const result = await handle.result
  assert.equal(result.ok, true)
  assert.equal(result.text, 'recovered')
  assert.deepEqual(result.route, handle.route)
  assert.equal(result.fallbackReason, handle.fallbackReason)
  assert.equal(result.attempts?.length, 2)
  assert.deepEqual(result.attempts?.map((attempt) => [
    attempt.role, attempt.slot, attempt.provider, attempt.model, attempt.reasoningEffort,
    attempt.classification, attempt.fallback,
  ]), [
    ['task', 'primary', 'p', 'm1', 'high', 'quota', false],
    ['task', 'fallback 1', 'p', 'm1', 'medium', 'ok', true],
  ])
  assert.equal(result.attempts?.[0]?.fallbackReason, undefined)
  assert.match(result.attempts?.[1]?.fallbackReason ?? '', /after primary \(quota\)/)
  assert.ok(result.attempts?.every((attempt) => !Number.isNaN(Date.parse(attempt.at))))
  assert.ok(logs.some((line) => /model: p\/m1 reasoningEffort=high/.test(line)))
  assert.ok(logs.some((line) => /activation failed: p\/m1 reasoningEffort=high classification=quota/.test(line)))
  assert.ok(logs.some((line) => /model: p\/m1 reasoningEffort=medium \(fallback: after primary \(quota\)\)/.test(line)))
  assert.ok(logs.every((line) => !/SECRET-TOKEN|Authorization|rate limited/.test(line)))
})

test('unsupported reasoning effort descends the effort ladder before switching routes', async () => {
  const specs: ActivationSpec[] = []
  const subagents: SubagentsLike = {
    async startActivation(spec) {
      specs.push(spec as unknown as ActivationSpec)
      if (specs.length === 1) throw Object.assign(new Error('unsupported reasoningEffort "high"'), { status: 400 })
      return completed('recovered', 'child-2')
    },
  }
  const logs: string[] = []
  const runner = createSpawnRunner(subagents, {
    task: {
      provider: 'p', model: 'm1', reasoningEffort: 'high',
      effortLadder: ['high', 'medium', 'low'],
      fallbacks: [{ provider: 'q', model: 'm2' }],
    },
  }, (message) => logs.push(message))
  const handle = await runner.run(task, 'prompt', exec())
  assert.equal(specs.length, 2)
  assert.deepEqual(specs.map((spec) => spec.agentOptions), [
    { provider: 'p', model: 'm1', reasoningEffort: 'high' },
    { provider: 'p', model: 'm1', reasoningEffort: 'medium' },
  ])
  assert.deepEqual(handle.route, { provider: 'p', model: 'm1', reasoningEffort: 'medium' })
  assert.equal(handle.fallbackReason, 'after primary (effort)')
  const result = await handle.result
  assert.equal(result.ok, true)
  assert.equal(result.text, 'recovered')
  assert.ok(logs.some((line) => /activation failed: p\/m1 reasoningEffort=high classification=effort/.test(line)))
})

test('model-unavailable on the primary route moves to the next fallback route', async () => {
  const specs: ActivationSpec[] = []
  const subagents: SubagentsLike = {
    async startActivation(spec) {
      specs.push(spec as unknown as ActivationSpec)
      if (specs.length <= 2) throw Object.assign(new Error('model_not_found'), { status: 404 })
      if (specs.length === 3) throw Object.assign(new Error('provider overloaded'), { status: 503 })
      return completed('fallback worked', 'child-4')
    },
  }
  const runner = createSpawnRunner(subagents, {
    task: {
      provider: 'p', model: 'm1', reasoningEffort: 'high', effortLadder: ['high', 'medium'],
      fallbacks: [{ provider: 'q', model: 'm2' }],
    },
  })
  const handle = await runner.run(task, 'prompt', exec())
  assert.deepEqual(specs.map((spec) => spec.agentOptions), [
    { provider: 'p', model: 'm1', reasoningEffort: 'high' },
    { provider: 'p', model: 'm1', reasoningEffort: 'medium' },
    { provider: 'q', model: 'm2', reasoningEffort: 'high' },
    { provider: 'q', model: 'm2', reasoningEffort: 'medium' },
  ])
  assert.deepEqual(handle.route, { provider: 'q', model: 'm2', reasoningEffort: 'medium' })
  assert.equal(
    handle.fallbackReason,
    'after primary (model-unavailable), fallback 1 (model-unavailable), fallback 2 (transient)',
  )
  const result = await handle.result
  assert.equal(result.ok, true)
  assert.equal(result.text, 'fallback worked')
})

test('permanent, unknown and cancelled activation errors stop without trying more candidates', async () => {
  const cases = [
    { error: { status: 401, message: 'unauthorized' }, expected: 'permanent' },
    { error: { status: 403, message: 'forbidden' }, expected: 'permanent' },
    { error: { status: 400, message: 'invalid request' }, expected: 'permanent' },
    { error: new Error('unexpected failure'), expected: 'unknown' },
    { error: Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }), expected: 'cancelled' },
  ] as const
  for (const entry of cases) {
    const specs: ActivationSpec[] = []
    const subagents: SubagentsLike = {
      async startActivation(spec) {
        specs.push(spec as unknown as ActivationSpec)
        throw entry.error as Error
      },
    }
    const runner = createSpawnRunner(subagents, {
      task: {
        provider: 'p', model: 'm1', reasoningEffort: 'high', effortLadder: ['high', 'low'],
        fallbacks: [{ model: 'm2' }],
      },
    })
    await assert.rejects(runner.run(task, 'prompt', exec()), (error: unknown) => {
      assert.ok(error instanceof SubagentLaunchError)
      assert.equal(error.classification, entry.expected)
      assert.equal(error.attempts.length, 1)
      assert.deepEqual(error.route, { provider: 'p', model: 'm1', reasoningEffort: 'high' })
      assert.match(error.message, new RegExp(`stopped at ${entry.expected}`))
      assert.match(error.message, /Attempts: primary p\/m1 reasoningEffort=high/)
      return true
    })
    assert.equal(specs.length, 1, entry.expected)
  }
})

test('an aborted signal prevents fallback even when the activation error looks retryable', async () => {
  for (const failure of [
    Object.assign(new Error('rate limited'), { status: 429 }),
    new Error('unexpected failure'),
  ]) {
    const controller = new AbortController()
    controller.abort()
    let calls = 0
    const subagents: SubagentsLike = {
      async startActivation() {
        calls++
        throw failure
      },
    }
    const runner = createSpawnRunner(subagents, {
      task: {
        provider: 'p', model: 'm1', reasoningEffort: 'high', effortLadder: ['high', 'low'],
        fallbacks: [{ model: 'm2' }],
      },
    })
    await assert.rejects(runner.run(task, 'prompt', exec(controller.signal)), (error: unknown) => {
      assert.ok(error instanceof SubagentLaunchError)
      assert.equal(error.classification, 'cancelled')
      assert.equal(error.attempts.length, 1)
      return true
    })
    assert.equal(calls, 1)
  }
})

test('exhausted activation candidates list every attempt and classification', async () => {
  const specs: ActivationSpec[] = []
  const logs: string[] = []
  const subagents: SubagentsLike = {
    async startActivation(spec) {
      specs.push(spec as unknown as ActivationSpec)
      if (specs.length === 1) throw Object.assign(new Error('rate limited'), { status: 429 })
      if (specs.length === 2) throw Object.assign(new Error('unsupported reasoningEffort'), { status: 400 })
      throw Object.assign(new Error('provider overloaded'), { status: 503 })
    },
  }
  const runner = createSpawnRunner(subagents, {
    task: {
      provider: 'p', model: 'm1', reasoningEffort: 'high', effortLadder: ['high', 'medium'],
      fallbacks: [{ provider: 'q', model: 'm2' }],
    },
  }, (message) => logs.push(message))
  await assert.rejects(runner.run(task, 'prompt', exec()), (error: unknown) => {
    assert.ok(error instanceof SubagentLaunchError)
    assert.equal(error.classification, 'transient')
    assert.equal(error.attempts.length, 4)
    assert.deepEqual(error.attempts.map((attempt) => [attempt.slot, attempt.classification]), [
      ['primary', 'quota'], ['fallback 1', 'effort'], ['fallback 2', 'transient'], ['fallback 3', 'transient'],
    ])
    assert.match(error.message, /all 4 candidate\(s\) failed; last classification transient/)
    assert.match(error.message, /primary p\/m1 reasoningEffort=high -> quota/)
    assert.match(error.message, /fallback 1 p\/m1 reasoningEffort=medium -> effort/)
    assert.match(error.message, /fallback 2 q\/m2 reasoningEffort=high -> transient/)
    assert.match(error.message, /fallback 3 q\/m2 reasoningEffort=medium -> transient/)
    assert.equal(error.journal.length, 4)
    assert.deepEqual(error.journal.map((record) => [record.slot, record.classification, record.fallback]), [
      ['primary', 'quota', false], ['fallback 1', 'effort', true],
      ['fallback 2', 'transient', true], ['fallback 3', 'transient', true],
    ])
    assert.ok(error.journal.every((record) => record.role === 'task'))
    assert.deepEqual(error.journal[2]?.provider, 'q')
    assert.deepEqual(error.journal[2]?.model, 'm2')
    return true
  })
  assert.equal(specs.length, 4)
  assert.equal(logs.filter((line) => /not retrying/.test(line)).length, 1)
})

test('never starts a second subagent before the previous activation attempt settled', async () => {
  let inFlight = 0
  let maxInFlight = 0
  let calls = 0
  let rejectFirst!: (error: Error) => void
  const subagents: SubagentsLike = {
    async startActivation() {
      calls++
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      try {
        if (calls === 1) {
          await new Promise<void>((_resolve, reject) => { rejectFirst = reject })
        }
        return completed(`ok-${calls}`, `child-${calls}`)
      } finally {
        inFlight--
      }
    },
  }
  const runner = createSpawnRunner(subagents, {
    task: {
      provider: 'p', model: 'm1', reasoningEffort: 'high', effortLadder: ['high', 'medium'],
      fallbacks: [{ model: 'm2' }],
    },
  })
  const pending = runner.run(task, 'prompt', exec())
  await settle()
  assert.equal(calls, 1)
  assert.equal(inFlight, 1)
  rejectFirst(Object.assign(new Error('rate limited'), { status: 429 }))
  const handle = await pending
  assert.equal(calls, 2)
  assert.equal(maxInFlight, 1)
  assert.equal(inFlight, 0)
  const result = await handle.result
  assert.equal(result.ok, true)
  assert.equal(result.text, 'ok-2')
})

test('runtime result failure is classified and never retried or re-launched', async () => {
  let calls = 0
  const logs: string[] = []
  const subagents: SubagentsLike = {
    async startActivation() {
      calls++
      return {
        childId: 'child-1',
        result: Promise.resolve({
          output: [{ type: 'text', text: 'partial' }],
          stopReason: 'error',
          diagnostic: 'provider overloaded',
        }),
      }
    },
  }
  const runner = createSpawnRunner(subagents, {
    task: {
      provider: 'p', model: 'm1', reasoningEffort: 'high', effortLadder: ['high', 'low'],
      fallbacks: [{ model: 'm2' }],
    },
  }, (message) => logs.push(message))
  const handle = await runner.run(task, 'prompt', exec())
  const result = await handle.result
  assert.equal(calls, 1)
  assert.equal(result.ok, false)
  assert.equal(result.text, 'partial')
  assert.equal(result.error, 'provider overloaded')
  assert.equal(result.classification, 'transient')
  assert.deepEqual(result.route, { provider: 'p', model: 'm1', reasoningEffort: 'high' })
  assert.deepEqual(handle.route, result.route)
  assert.ok(logs.some((line) => /runtime failure: p\/m1 reasoningEffort=high classification=transient; not retrying/.test(line)))
})

test('runtime rejection is not retried even when quota and candidates remain', async () => {
  let calls = 0
  const specs: ActivationSpec[] = []
  const subagents: SubagentsLike = {
    async startActivation(spec) {
      specs.push(spec as unknown as ActivationSpec)
      calls++
      if (calls === 1) throw Object.assign(new Error('rate limited'), { status: 429 })
      return {
        childId: 'child-2',
        result: Promise.reject(Object.assign(new Error('rate limited again'), { status: 429 })),
      }
    },
  }
  const runner = createSpawnRunner(subagents, {
    task: {
      provider: 'p', model: 'm1', reasoningEffort: 'high', effortLadder: ['high', 'medium', 'low'],
      fallbacks: [{ model: 'm2' }],
    },
  })
  const handle = await runner.run(task, 'prompt', exec())
  assert.equal(calls, 2)
  assert.equal(handle.fallbackReason, 'after primary (quota)')
  const result = await handle.result
  assert.equal(calls, 2)
  assert.equal(result.ok, false)
  assert.equal(result.error, 'rate limited again')
  assert.equal(result.classification, 'quota')
  assert.deepEqual(result.route, { provider: 'p', model: 'm1', reasoningEffort: 'medium' })
  assert.equal(result.fallbackReason, 'after primary (quota)')
  assert.deepEqual(specs[1]?.agentOptions, { provider: 'p', model: 'm1', reasoningEffort: 'medium' })
})

test('audit uses the auditor fallback chain and does not retry runtime failures', async () => {
  const specs: ActivationSpec[] = []
  const logs: string[] = []
  const subagents: SubagentsLike = {
    async startActivation(spec) {
      specs.push(spec as unknown as ActivationSpec)
      if (specs.length === 1) throw Object.assign(new Error('bad gateway'), { status: 502 })
      return completed('No mismatches', 'audit-2')
    },
  }
  const runner = createSpawnRunner(subagents, {
    auditor: { provider: 'q', model: 'a1', effortLadder: ['high', 'low'], fallbacks: [{ model: 'a2' }] },
  }, (message) => logs.push(message))
  const handle = await runner.audit('audit prompt', exec(), '/proj')
  assert.equal(specs.length, 2)
  assert.deepEqual(specs[0]?.agentOptions, { provider: 'q', model: 'a1', reasoningEffort: 'high' })
  assert.deepEqual(specs[1]?.agentOptions, { provider: 'q', model: 'a1', reasoningEffort: 'low' })
  assert.equal(specs[1]?.agentPreset, AUDITOR_PRESET)
  assert.equal(handle.fallbackReason, 'after primary (transient)')
  const result = await handle.result
  assert.equal(result.ok, true)
  assert.equal(result.text, 'No mismatches')
  assert.ok(logs.some((line) => /auditor subagent activation failed: q\/a1 reasoningEffort=high classification=transient/.test(line)))

  let calls = 0
  const failing: SubagentsLike = {
    async startActivation() {
      calls++
      return {
        childId: 'audit-1',
        result: Promise.reject(Object.assign(new Error('rate limit exceeded'), { status: 429 })),
      }
    },
  }
  const failingRunner = createSpawnRunner(failing, {
    auditor: { provider: 'q', model: 'a1', fallbacks: [{ model: 'a2' }] },
  })
  const failedHandle = await failingRunner.audit('audit', exec())
  const failed = await failedHandle.result
  assert.equal(calls, 1)
  assert.equal(failed.ok, false)
  assert.equal(failed.classification, 'quota')
  assert.deepEqual(failed.route, { provider: 'q', model: 'a1' })
})

test('launchTask includes actual route and fallback reason in done summary', async () => {
  const { guardian, root } = await makeGuardian()
  const logs: string[] = []
  let calls = 0
  const subagents: SubagentsLike = {
    async startActivation() {
      calls++
      if (calls === 1) throw Object.assign(new Error('rate limited'), { status: 429 })
      return completed('built it', 'child-2')
    },
  }
  const runner = createSpawnRunner(subagents, {
    task: { provider: 'p', model: 'm1', reasoningEffort: 'high', effortLadder: ['high', 'medium', 'low'] },
  }, (message) => logs.push(message))
  const launched = await launchTask(guardian, runner, root, {
    title: 'one', description: 'd', requirementIds: ['R01'],
  }, exec())
  assert.equal(launched.childId, 'child-2')
  const stored = await waitForTask(guardian, root, 'one', (item) => item.status === 'done')
  assert.match(stored?.summary ?? '', /built it/)
  assert.match(stored?.summary ?? '', /route: provider=p model=m1 reasoningEffort=medium/)
  assert.match(stored?.summary ?? '', /fallback: after primary \(quota\)/)
  assert.doesNotMatch(stored?.summary ?? '', /classification/)
  assert.ok(logs.some((line) => /p\/m1 reasoningEffort=medium \(fallback: after primary \(quota\)\)/.test(line)))

  let primaryCalls = 0
  const primarySubagents: SubagentsLike = {
    async startActivation() {
      primaryCalls++
      return completed('primary ok', 'child-primary')
    },
  }
  const primaryRunner = createSpawnRunner(primarySubagents, {
    task: { provider: 'p', model: 'm1', reasoningEffort: 'high' },
  })
  await launchTask(guardian, primaryRunner, root, {
    title: 'two', description: 'd', requirementIds: ['R02'],
  }, exec())
  const second = await waitForTask(guardian, root, 'two', (item) => item.status === 'done')
  assert.equal(primaryCalls, 1)
  assert.match(second?.summary ?? '', /^primary ok\n/)
  assert.match(second?.summary ?? '', /route: provider=p model=m1 reasoningEffort=high/)
  assert.doesNotMatch(second?.summary ?? '', /fallback:/)
})

test('launchTask stores runtime route, fallback reason and classification in failed task error without retrying', async () => {
  const { guardian, root } = await makeGuardian()
  let calls = 0
  const logs: string[] = []
  const subagents: SubagentsLike = {
    async startActivation() {
      calls++
      if (calls === 1) throw Object.assign(new Error('rate limited'), { status: 429 })
      return {
        childId: 'child-2',
        result: Promise.resolve({
          output: [{ type: 'text', text: 'partial' }],
          stopReason: 'error',
          diagnostic: 'provider overloaded',
        }),
      }
    },
  }
  const runner = createSpawnRunner(subagents, {
    task: {
      provider: 'p', model: 'm1', reasoningEffort: 'high', effortLadder: ['high', 'medium', 'low'],
      fallbacks: [{ model: 'm2' }],
    },
  }, (message) => logs.push(message))
  await launchTask(guardian, runner, root, { title: 'one', description: 'd', requirementIds: ['R01'] }, exec())
  const stored = await waitForTask(guardian, root, 'one', (item) => item.status === 'failed')
  assert.equal(calls, 2)
  assert.match(stored?.error ?? '', /provider overloaded/)
  assert.match(stored?.error ?? '', /route: provider=p model=m1 reasoningEffort=medium/)
  assert.match(stored?.error ?? '', /fallback: after primary \(quota\)/)
  assert.match(stored?.error ?? '', /classification: transient/)
  assert.ok(logs.some((line) => /runtime failure: p\/m1 reasoningEffort=medium classification=transient; not retrying/.test(line)))
  assert.deepEqual(stored?.attempts?.map((attempt) => [
    attempt.slot, attempt.model, attempt.reasoningEffort, attempt.classification, attempt.fallback,
  ]), [
    ['primary', 'm1', 'high', 'quota', false],
    ['fallback 1', 'm1', 'medium', 'transient', true],
  ])
  assert.equal(stored?.attempts?.[1]?.fallbackReason, 'after primary (quota)')
})

test('launchTask stores all attempted routes and classification when activation candidates are exhausted', async () => {
  const { guardian, root } = await makeGuardian()
  const subagents: SubagentsLike = {
    async startActivation() {
      throw Object.assign(new Error('provider overloaded'), { status: 503 })
    },
  }
  const runner = createSpawnRunner(subagents, {
    task: {
      provider: 'p', model: 'm1', reasoningEffort: 'high', effortLadder: ['high', 'medium'],
      fallbacks: [{ provider: 'q', model: 'm2' }],
    },
  })
  await assert.rejects(launchTask(guardian, runner, root, {
    title: 'one', description: 'd', requirementIds: ['R01'],
  }, exec()), (error: unknown) => {
    assert.ok(error instanceof SubagentLaunchError)
    assert.equal(error.classification, 'transient')
    assert.equal(error.attempts.length, 4)
    return true
  })
  const state = await guardian.status(root)
  const stored = state?.tasks[0]
  assert.equal(stored?.status, 'failed')
  assert.match(stored?.error ?? '', /all 4 candidate\(s\) failed/)
  assert.match(stored?.error ?? '', /primary p\/m1 reasoningEffort=high -> transient/)
  assert.match(stored?.error ?? '', /fallback 1 p\/m1 reasoningEffort=medium -> transient/)
  assert.match(stored?.error ?? '', /fallback 2 q\/m2 reasoningEffort=high -> transient/)
  assert.match(stored?.error ?? '', /fallback 3 q\/m2 reasoningEffort=medium -> transient/)
  assert.deepEqual(stored?.attempts?.map((attempt) => [
    attempt.role, attempt.slot, attempt.provider, attempt.model, attempt.classification, attempt.fallback,
  ]), [
    ['task', 'primary', 'p', 'm1', 'transient', false],
    ['task', 'fallback 1', 'p', 'm1', 'transient', true],
    ['task', 'fallback 2', 'q', 'm2', 'transient', true],
    ['task', 'fallback 3', 'q', 'm2', 'transient', true],
  ])
  assert.deepEqual(state?.requirements.map((requirement) => requirement.status), ['open', 'open'])
})

test('launchTask keeps summary and error unchanged when no route or fallback is present', async () => {
  const { guardian, root } = await makeGuardian()
  let finish!: (result: RunResult) => void
  const runner: TaskRunner = {
    async run() {
      return { childId: 'child-1', result: new Promise<RunResult>((resolve) => { finish = resolve }) }
    },
    async audit() { throw new Error('unused') },
  }
  await launchTask(guardian, runner, root, { title: 'one', description: 'd', requirementIds: ['R01'] }, exec())
  finish({ ok: true, text: 'built it' })
  assert.equal((await waitForTask(guardian, root, 'one', (item) => item.status === 'done')).summary, 'built it')
  await launchTask(guardian, runner, root, { title: 'two', description: 'd', requirementIds: ['R01'] }, exec())
  finish({ ok: false, text: '', error: 'boom' })
  const stored = await waitForTask(guardian, root, 'two', (item) => item.status === 'failed')
  assert.equal(stored?.error, 'boom')
  assert.equal(stored?.summary, '')

  const plainGuardian = await makeGuardian('1. A')
  const plain: SubagentsLike = {
    async startActivation() {
      return {
        childId: 'plain-1',
        result: Promise.resolve({ output: [], stopReason: 'error', diagnostic: 'boom' }),
      }
    },
  }
  const plainRunner = createSpawnRunner(plain)
  await launchTask(plainGuardian.guardian, plainRunner, plainGuardian.root, {
    title: 'three', description: 'd', requirementIds: ['R01'],
  }, exec())
  const third = await waitForTask(plainGuardian.guardian, plainGuardian.root, 'three', (item) => item.status === 'failed')
  assert.equal(third?.error, 'boom')
  assert.equal(third?.summary, '')
  assert.equal(third?.attempts?.length, 1)
  assert.deepEqual(
    { role: third?.attempts?.[0]?.role, classification: third?.attempts?.[0]?.classification, fallback: third?.attempts?.[0]?.fallback },
    { role: 'task', classification: 'unknown', fallback: false },
  )
  assert.equal('provider' in (third?.attempts?.[0] ?? {}), false)
  assert.equal('model' in (third?.attempts?.[0] ?? {}), false)
})

test('blind acceptance failure report includes auditor route and classification', async () => {
  const { guardian, root } = await makeGuardian('1. A')
  const subagents: SubagentsLike = {
    async startActivation() {
      return {
        childId: 'audit-1',
        result: Promise.reject(Object.assign(new Error('rate limit exceeded'), { status: 429 })),
      }
    },
  }
  const runner = createSpawnRunner(subagents, {
    auditor: { provider: 'q', model: 'a1', fallbacks: [{ model: 'a2' }] },
  })
  const result = await runBlindAcceptance(guardian, runner, root, exec())
  assert.equal(result?.ok, false)
  assert.match(result?.report ?? '', /rate limit exceeded/)
  assert.match(result?.report ?? '', /route: provider=q model=a1/)
  assert.match(result?.report ?? '', /classification: quota/)
  const saved = (await guardian.status(root))?.acceptance
  assert.equal(saved?.attempts?.length, 1)
  assert.deepEqual(
    {
      role: saved?.attempts?.[0]?.role,
      provider: saved?.attempts?.[0]?.provider,
      model: saved?.attempts?.[0]?.model,
      slot: saved?.attempts?.[0]?.slot,
      classification: saved?.attempts?.[0]?.classification,
      fallback: saved?.attempts?.[0]?.fallback,
    },
    { role: 'auditor', provider: 'q', model: 'a1', slot: 'primary', classification: 'quota', fallback: false },
  )
})

test('attempt journal records the full fallback chain on successful task completion', async () => {
  const { guardian, root } = await makeGuardian('1. A')
  let calls = 0
  const subagents: SubagentsLike = {
    async startActivation() {
      calls++
      if (calls === 1) throw Object.assign(new Error('rate limited'), { status: 429 })
      if (calls === 2) throw Object.assign(new Error('model_not_found'), { status: 404 })
      return completed('finished', 'child-3')
    },
  }
  const logs: string[] = []
  const runner = createSpawnRunner(subagents, {
    task: {
      provider: 'p', model: 'm1', reasoningEffort: 'high',
      fallbacks: [
        { provider: 'q', model: 'm2', reasoningEffort: 'low' },
        { provider: 'q', model: 'm3' },
      ],
    },
  }, (message) => logs.push(message))
  await launchTask(guardian, runner, root, { title: 'one', description: 'd', requirementIds: ['R01'] }, exec())
  const stored = await waitForTask(guardian, root, 'one', (item) => item.status === 'done')
  assert.equal(calls, 3)
  assert.deepEqual(stored?.attempts?.map((attempt) => [
    attempt.role, attempt.slot, attempt.provider, attempt.model, attempt.reasoningEffort,
    attempt.classification, attempt.fallback,
  ]), [
    ['task', 'primary', 'p', 'm1', 'high', 'quota', false],
    ['task', 'fallback 1', 'q', 'm2', 'low', 'model-unavailable', true],
    ['task', 'fallback 2', 'q', 'm3', 'high', 'ok', true],
  ])
  assert.equal(stored?.attempts?.[0]?.fallbackReason, undefined)
  assert.match(stored?.attempts?.[1]?.fallbackReason ?? '', /after primary \(quota\)/)
  assert.match(stored?.attempts?.[2]?.fallbackReason ?? '', /after primary \(quota\), fallback 1 \(model-unavailable\)/)
  assert.ok(stored?.attempts?.every((attempt) => Number.isFinite(Date.parse(attempt.at))))
  assert.ok(logs.some((line) => /task subagent activation failed: .* classification=quota/.test(line)))
  assert.ok(logs.some((line) => /task subagent activation failed: .* classification=model-unavailable/.test(line)))
})

test('auditor fallback chain is journaled on the saved acceptance report', async () => {
  const { guardian, root } = await makeGuardian('1. A')
  let calls = 0
  const subagents: SubagentsLike = {
    async startActivation() {
      calls++
      if (calls === 1) throw Object.assign(new Error('unsupported reasoningEffort'), { status: 400 })
      return completed('No mismatches', 'audit-2')
    },
  }
  const runner = createSpawnRunner(subagents, {
    auditor: { provider: 'q', model: 'a1', effortLadder: ['high', 'low'] },
  })
  const result = await runBlindAcceptance(guardian, runner, root, exec())
  assert.equal(result?.ok, true)
  const saved = (await guardian.status(root))?.acceptance
  assert.equal(saved?.report, 'No mismatches')
  assert.deepEqual(saved?.attempts?.map((attempt) => [
    attempt.role, attempt.slot, attempt.reasoningEffort, attempt.classification, attempt.fallback,
  ]), [
    ['auditor', 'primary', 'high', 'effort', false],
    ['auditor', 'fallback 1', 'low', 'ok', true],
  ])
  assert.match(saved?.attempts?.[1]?.fallbackReason ?? '', /after primary \(effort\)/)
  assert.equal('evidence' in (saved ?? {}), false)
})

test('provider secrets never reach the attempt journal, task state, logs or guardian_status', async () => {
  const { guardian, root } = await makeGuardian('1. A')
  const logs: string[] = []
  const activationSecret = 'Authorization: Bearer SECRET-ACTIVATION-TOKEN api_key=SUPERSECRETKEY'
  const runtimeSecret = 'Bearer SECRET-RUNTIME-TOKEN password=hunter2 sk-abcdef123456'
  const subagents: SubagentsLike = {
    async startActivation() {
      throw Object.assign(new Error(activationSecret), { status: 503 })
    },
  }
  const activationRunner = createSpawnRunner(subagents, {
    task: { provider: 'p', model: 'm1', fallbacks: [{ model: 'm2' }] },
  }, (message) => logs.push(message))
  await assert.rejects(
    launchTask(guardian, activationRunner, root, { title: 'one', description: 'd', requirementIds: ['R01'] }, exec()),
  )
  let runtimeCalls = 0
  const runtimeSubagents: SubagentsLike = {
    async startActivation() {
      runtimeCalls++
      if (runtimeCalls === 1) throw Object.assign(new Error('rate limited'), { status: 429 })
      return {
        childId: 'child-1',
        result: Promise.resolve({
          output: [{ type: 'text', text: runtimeSecret }],
          stopReason: 'error',
          diagnostic: runtimeSecret,
        }),
      }
    },
  }
  const runtimeRunner = createSpawnRunner(runtimeSubagents, {
    task: { provider: 'p', model: 'm1', fallbacks: [{ model: 'm2' }] },
  }, (message) => logs.push(message))
  await launchTask(guardian, runtimeRunner, root, { title: 'two', description: 'd', requirementIds: ['R01'] }, exec())
  await waitForTask(guardian, root, 'two', (item) => item.status === 'failed')
  const state = (await guardian.status(root))!
  const serialized = JSON.stringify(state)
  for (const secret of ['SECRET-ACTIVATION-TOKEN', 'SUPERSECRETKEY', 'SECRET-RUNTIME-TOKEN', 'hunter2', 'sk-abcdef123456']) {
    assert.equal(serialized.includes(secret), false, `state leaked ${secret}`)
    assert.equal(logs.join('\n').includes(secret), false, `logs leaked ${secret}`)
  }
  for (const entry of logs) {
    assert.doesNotMatch(entry, /Authorization|api_key|password=|Bearer SECRET/, entry)
  }
  const { formatStatusReport } = await import('./tools.js')
  const status = formatStatusReport(state, undefined, 'full')
  for (const secret of ['SECRET-ACTIVATION-TOKEN', 'SUPERSECRETKEY', 'SECRET-RUNTIME-TOKEN', 'hunter2', 'sk-abcdef123456']) {
    assert.equal(status.includes(secret), false, `status leaked ${secret}`)
  }
  const failed = state.tasks[0]!
  assert.equal(failed.attempts?.length, 2)
  assert.deepEqual(failed.attempts?.map((attempt) => attempt.classification), ['transient', 'transient'])
  assert.equal(failed.attempts?.[0]?.role, 'task')
  assert.equal(failed.attempts?.[0]?.fallback, false)
  assert.equal(failed.attempts?.[1]?.fallback, true)
})

test('launchTasks bounds parallel starts and waits for every task result', async () => {
  const { guardian, root } = await makeGuardian('1. A\n2. B\n3. C\n4. D')
  const started: string[] = []
  const resolvers = new Map<string, (result: RunResult) => void>()
  let active = 0
  let maxActive = 0
  const runner: TaskRunner = {
    async run(t) {
      started.push(t.title)
      active++
      maxActive = Math.max(maxActive, active)
      return {
        childId: `child-${t.title}`,
        result: new Promise<RunResult>((resolve) => {
          resolvers.set(t.title, (result) => {
            active--
            resolve(result)
          })
        }),
      }
    },
    async audit() { throw new Error('unused') },
  }
  const inputs = ['one', 'two', 'three', 'four'].map((title, index) => ({
    title, description: 'd', requirementIds: [`R0${index + 1}`],
  }))
  const batch = launchTasks(guardian, runner, root, inputs, exec(), { concurrency: 2 })
  const waitFor = async (predicate: () => boolean) => {
    for (let i = 0; i < 200; i++) {
      if (predicate()) return
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    assert.fail('timed out waiting for task launch')
  }
  await waitFor(() => started.length === 2)
  assert.deepEqual(started, ['one', 'two'])
  assert.equal(maxActive, 2)
  resolvers.get('one')!({ ok: true, text: 'one done' })
  await waitFor(() => started.length === 3)
  resolvers.get('two')!({ ok: true, text: 'two done' })
  await waitFor(() => started.length === 4)
  resolvers.get('three')!({ ok: true, text: 'three done' })
  resolvers.get('four')!({ ok: true, text: 'four done' })
  const results = await batch
  assert.deepEqual(results.map((r) => r.index), [0, 1, 2, 3])
  assert.deepEqual(results.map((r) => r.ok), [true, true, true, true])
  assert.deepEqual(results.map((r) => r.task?.status), ['done', 'done', 'done', 'done'])
  assert.equal(maxActive, 2)
})

test('launchTasks does not start new tasks after the tool call is aborted', async () => {
  const { guardian, root } = await makeGuardian('1. A\n2. B\n3. C')
  const controller = new AbortController()
  const started: string[] = []
  let release!: (result: RunResult) => void
  const runner: TaskRunner = {
    async run(t) {
      started.push(t.title)
      controller.abort()
      return {
        childId: `child-${t.title}`,
        result: new Promise<RunResult>((resolve) => { release = resolve }),
      }
    },
    async audit() { throw new Error('unused') },
  }
  const inputs = ['one', 'two', 'three'].map((title, index) => ({
    title, description: 'd', requirementIds: [`R0${index + 1}`],
  }))
  const batch = launchTasks(
    guardian, runner, root, inputs,
    { agent: { session: { id: 's1' } }, signal: controller.signal },
    { concurrency: 1 },
  )
  for (let i = 0; i < 200 && started.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(started, ['one'])
  release({ ok: true, text: 'one done' })
  const results = await batch
  assert.deepEqual(started, ['one'])
  assert.equal(results.length, 3)
  assert.equal(results[0]!.ok, true)
  assert.equal(results[0]!.task?.status, 'done')
  assert.deepEqual(results.slice(1).map((r) => r.skipped), [true, true])
  assert.match(results[1]!.error ?? '', /cancelled before start/i)
  const state = (await guardian.status(root))!
  assert.deepEqual(state.tasks.map((t) => t.title), ['one'])
  assert.equal(state.tasks[0]!.status, 'done')
  assert.deepEqual(state.requirements.map((r) => r.status), ['in-progress', 'open', 'open'])
})

test('launchTasks refuses to start any task when the signal is already aborted', async () => {
  const { guardian, root } = await makeGuardian('1. A\n2. B')
  const controller = new AbortController()
  controller.abort()
  const started: string[] = []
  const runner: TaskRunner = {
    async run(t) {
      started.push(t.title)
      return { childId: 'unexpected', result: Promise.resolve({ ok: true, text: 'unexpected' }) }
    },
    async audit() { throw new Error('unused') },
  }
  const inputs = ['one', 'two'].map((title, index) => ({
    title, description: 'd', requirementIds: [`R0${index + 1}`],
  }))
  const results = await launchTasks(
    guardian, runner, root, inputs,
    { agent: { session: { id: 's1' } }, signal: controller.signal },
  )
  assert.deepEqual(started, [])
  assert.deepEqual(results.map((r) => r.skipped), [true, true])
  const state = (await guardian.status(root))!
  assert.equal(state.tasks.length, 0)
  assert.deepEqual(state.requirements.map((r) => r.status), ['open', 'open'])
})
