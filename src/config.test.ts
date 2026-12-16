import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseGuardianConfig } from './config.js'
import type { PluginCtx, ToolDefinition } from './dsh.js'
import { apply } from './index.js'

test('parseGuardianConfig returns normalized per-role model options', () => {
  assert.deepEqual(parseGuardianConfig(undefined), {})
  assert.deepEqual(parseGuardianConfig({}), {})
  assert.deepEqual(parseGuardianConfig({
    models: {
      task: { provider: 'p', model: 'task-model', reasoningEffort: 'high', maxTokens: 2048 },
      auditor: { provider: 'q', model: 'audit-model' },
    },
  }), {
    task: { provider: 'p', model: 'task-model', reasoningEffort: 'high', maxTokens: 2048 },
    auditor: { provider: 'q', model: 'audit-model' },
  })
})

test('parseGuardianConfig rejects unknown roles, fields and invalid values', () => {
  assert.throws(() => parseGuardianConfig({ models: { helper: { model: 'x' } } }), /unknown role "helper"/)
  assert.throws(() => parseGuardianConfig({ models: { task: { temperature: 1 } } }), /unknown field "temperature"/)
  assert.throws(() => parseGuardianConfig({ models: { task: { provider: 1 } } }), /models\.task\.provider must be a non-empty string/)
  assert.throws(() => parseGuardianConfig({ models: { auditor: { model: ' ' } } }), /models\.auditor\.model must be a non-empty string/)
  assert.throws(() => parseGuardianConfig({ models: { task: { maxTokens: 0 } } }), /models\.task\.maxTokens must be a positive integer/)
  assert.throws(() => parseGuardianConfig({ models: { task: { maxTokens: 1.5 } } }), /models\.task\.maxTokens must be a positive integer/)
  assert.throws(() => parseGuardianConfig({ models: 'free' }), /models must be an object/)
})

test('apply wires the configured auditor model into guardian_blind_accept', async () => {
  const root = await mkdtemp(join(tmpdir(), 'guardian-config-'))
  const tools: ToolDefinition[] = []
  let request: { agentOptions?: unknown } | undefined
  const ctx = {
    tools: { register: (definition: ToolDefinition) => (tools.push(definition), () => {}) },
    subagents: {
      startActivation: async (spec: { request: { agentOptions?: unknown } }) => {
        request = spec.request
        return { childId: 'child-1', result: Promise.resolve({ output: [{ type: 'text', text: 'No mismatches' }], stopReason: 'completed' }) }
      },
    },
    workingDirectory: { get: () => root },
    webServer: { register: () => () => {} },
    effect: (fn: () => unknown) => fn(),
    provide: () => {},
    get: () => undefined,
  } as unknown as PluginCtx
  apply(ctx, {
    models: {
      task: { provider: 'p', model: 'task-model' },
      auditor: { provider: 'q', model: 'audit-model', maxTokens: 4096 },
    },
  })
  const exec = { agent: { session: { id: 's1' } }, signal: new AbortController().signal }
  const call = (name: string, args: unknown) => tools.find((t) => t.name === name)!.execute(args as never, exec)
  await call('guardian_init', { text: '1. A' })
  await call('guardian_blind_accept', {})
  assert.deepEqual(request?.agentOptions, { provider: 'q', model: 'audit-model', maxTokens: 4096 })
})
