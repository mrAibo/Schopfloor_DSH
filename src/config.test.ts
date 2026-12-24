import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ConfigError, assertStrictKeys, assertStrictObject, parseAllowedPolicy, parseDeniedPolicy,
  expandRoleCandidates, parseGuardianConfig, parseMonotonicLimit, parseTaskToolPolicy,
} from './config.js'
import type { HttpHeaders, HttpReq, HttpRes, PluginCtx, ToolDefinition } from './dsh.js'
import { apply } from './index.js'

function configError(fn: () => unknown): ConfigError {
  try {
    fn()
  } catch (error) {
    assert.ok(error instanceof ConfigError, `expected ConfigError, got ${String(error)}`)
    assert.ok(error instanceof Error)
    return error
  }
  assert.fail('expected a ConfigError to be thrown')
}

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

test('parseGuardianConfig accepts ordered fallbacks and effortLadder and keeps old configs unchanged', () => {
  assert.deepEqual(parseGuardianConfig({
    models: {
      task: {
        provider: 'p', model: 'primary', reasoningEffort: 'high', maxTokens: 2048,
        fallbacks: [
          { model: 'secondary' },
          { provider: 'q', model: 'third', reasoningEffort: 'medium', maxTokens: 1024 },
        ],
        effortLadder: ['high', 'medium', 'low'],
      },
      auditor: { model: 'auditor-model', effortLadder: ['high', 'low'] },
    },
  }), {
    task: {
      provider: 'p', model: 'primary', reasoningEffort: 'high', maxTokens: 2048,
      fallbacks: [
        { model: 'secondary' },
        { provider: 'q', model: 'third', reasoningEffort: 'medium', maxTokens: 1024 },
      ],
      effortLadder: ['high', 'medium', 'low'],
    },
    auditor: { model: 'auditor-model', effortLadder: ['high', 'low'] },
  })

  // Old configs and configs without the new fields parse exactly as before.
  assert.deepEqual(parseGuardianConfig({
    models: { task: { provider: 'p', model: 'm', reasoningEffort: 'high', maxTokens: 10 } },
  }), { task: { provider: 'p', model: 'm', reasoningEffort: 'high', maxTokens: 10 } })
  assert.deepEqual(parseGuardianConfig({ models: { task: {} } }), {})
  assert.deepEqual(parseGuardianConfig({ models: { task: { effortLadder: ['high', 'low'] } } }), {
    task: { effortLadder: ['high', 'low'] },
  })
})

test('parseGuardianConfig strictly validates fallbacks and effortLadder paths', () => {
  for (const invalid of ['x', {}, null, 42, []]) {
    const error = configError(() => parseGuardianConfig({ models: { task: { fallbacks: invalid } } }))
    assert.equal(error.code, 'CONFIG_INVALID')
    assert.equal(error.path, 'models.task.fallbacks', `fallbacks=${JSON.stringify(invalid)}`)
  }
  for (const invalid of ['x', {}, null, 42, []]) {
    const error = configError(() => parseGuardianConfig({ models: { task: { effortLadder: invalid } } }))
    assert.equal(error.code, 'CONFIG_INVALID')
    assert.equal(error.path, 'models.task.effortLadder', `effortLadder=${JSON.stringify(invalid)}`)
  }

  const emptyFallback = configError(() => parseGuardianConfig({ models: { task: { fallbacks: [{}] } } }))
  assert.equal(emptyFallback.code, 'CONFIG_INVALID')
  assert.equal(emptyFallback.path, 'models.task.fallbacks[0]')
  assert.match(emptyFallback.message, /must not be empty/)

  const nonObjectFallback = configError(() => parseGuardianConfig({ models: { task: { fallbacks: ['m'] } } }))
  assert.equal(nonObjectFallback.code, 'CONFIG_INVALID')
  assert.equal(nonObjectFallback.path, 'models.task.fallbacks[0]')

  const unknownFallbackField = configError(() => parseGuardianConfig({
    models: { task: { fallbacks: [{ model: 'm', temperature: 1 }] } },
  }))
  assert.equal(unknownFallbackField.code, 'CONFIG_INVALID')
  assert.equal(unknownFallbackField.path, 'models.task.fallbacks[0]')
  assert.match(unknownFallbackField.message, /unknown field "temperature" in models\.task\.fallbacks\[0\]/)

  const badFallbackProvider = configError(() => parseGuardianConfig({
    models: { task: { fallbacks: [{ provider: ' ' }] } },
  }))
  assert.equal(badFallbackProvider.code, 'CONFIG_INVALID')
  assert.equal(badFallbackProvider.path, 'models.task.fallbacks[0].provider')

  const badFallbackTokens = configError(() => parseGuardianConfig({
    models: { task: { fallbacks: [{ maxTokens: 1.5 }] } },
  }))
  assert.equal(badFallbackTokens.code, 'CONFIG_INVALID')
  assert.equal(badFallbackTokens.path, 'models.task.fallbacks[0].maxTokens')
  assert.match(badFallbackTokens.message, /positive integer/)

  const unknownRoleField = configError(() => parseGuardianConfig({
    models: { task: { provider: 'p', strategy: 'x' } },
  }))
  assert.equal(unknownRoleField.code, 'CONFIG_INVALID')
  assert.equal(unknownRoleField.path, 'models.task')

  const badLadderEntry = configError(() => parseGuardianConfig({
    models: { task: { effortLadder: ['high', ''] } },
  }))
  assert.equal(badLadderEntry.code, 'CONFIG_INVALID')
  assert.equal(badLadderEntry.path, 'models.task.effortLadder[1]')
  assert.match(badLadderEntry.message, /non-empty string/)

  const nonStringLadderEntry = configError(() => parseGuardianConfig({
    models: { task: { effortLadder: [42] } },
  }))
  assert.equal(nonStringLadderEntry.code, 'CONFIG_INVALID')
  assert.equal(nonStringLadderEntry.path, 'models.task.effortLadder[0]')

  const duplicateLadder = configError(() => parseGuardianConfig({
    models: { task: { effortLadder: ['high', 'low', 'high'] } },
  }))
  assert.equal(duplicateLadder.code, 'CONFIG_INVALID')
  assert.equal(duplicateLadder.path, 'models.task.effortLadder[2]')
  assert.match(duplicateLadder.message, /duplicates "high"/)

  const unknownRole = configError(() => parseGuardianConfig({ models: { helper: { model: 'x' } } }))
  assert.equal(unknownRole.code, 'CONFIG_INVALID')
  assert.equal(unknownRole.path, 'models')
})

test('expandRoleCandidates walks primary then fallbacks and descends each effort ladder', () => {
  assert.deepEqual(expandRoleCandidates({
    provider: 'p', model: 'primary', reasoningEffort: 'high', maxTokens: 1000,
    effortLadder: ['high', 'medium', 'low'],
    fallbacks: [
      { model: 'secondary' },
      { provider: 'q', model: 'tertiary', reasoningEffort: 'medium', maxTokens: 500 },
    ],
  }), [
    { provider: 'p', model: 'primary', reasoningEffort: 'high', maxTokens: 1000 },
    { provider: 'p', model: 'primary', reasoningEffort: 'medium', maxTokens: 1000 },
    { provider: 'p', model: 'primary', reasoningEffort: 'low', maxTokens: 1000 },
    { provider: 'p', model: 'secondary', reasoningEffort: 'high', maxTokens: 1000 },
    { provider: 'p', model: 'secondary', reasoningEffort: 'medium', maxTokens: 1000 },
    { provider: 'p', model: 'secondary', reasoningEffort: 'low', maxTokens: 1000 },
    { provider: 'q', model: 'tertiary', reasoningEffort: 'medium', maxTokens: 500 },
    { provider: 'q', model: 'tertiary', reasoningEffort: 'low', maxTokens: 500 },
  ])

  // Never try a step above the route's own base effort.
  assert.deepEqual(expandRoleCandidates({
    provider: 'p', model: 'm', reasoningEffort: 'medium', effortLadder: ['high', 'medium', 'low'],
  }), [
    { provider: 'p', model: 'm', reasoningEffort: 'medium' },
    { provider: 'p', model: 'm', reasoningEffort: 'low' },
  ])

  // A base effort missing from the ladder is kept first, then the whole ladder.
  assert.deepEqual(expandRoleCandidates({
    provider: 'p', model: 'm', reasoningEffort: 'turbo', effortLadder: ['high', 'low'],
  }), [
    { provider: 'p', model: 'm', reasoningEffort: 'turbo' },
    { provider: 'p', model: 'm', reasoningEffort: 'high' },
    { provider: 'p', model: 'm', reasoningEffort: 'low' },
  ])

  // A ladder without a base effort expands into the ladder steps.
  assert.deepEqual(expandRoleCandidates({
    provider: 'p', model: 'm', effortLadder: ['high', 'medium', 'low'],
  }), [
    { provider: 'p', model: 'm', reasoningEffort: 'high' },
    { provider: 'p', model: 'm', reasoningEffort: 'medium' },
    { provider: 'p', model: 'm', reasoningEffort: 'low' },
  ])

  // Without effort settings there is exactly one candidate and no extra keys.
  assert.deepEqual(expandRoleCandidates({}), [{}])
  assert.deepEqual(expandRoleCandidates({ provider: 'p', model: 'm' }), [{ provider: 'p', model: 'm' }])
  assert.deepEqual(expandRoleCandidates({ model: 'm', effortLadder: [] }), [{ model: 'm' }])
})

test('parseGuardianConfig parses and strictly validates http.trustedHosts without breaking models', () => {
  assert.deepEqual(parseGuardianConfig({ http: { trustedHosts: ['devbox.local:8080', '192.168.1.20', '[fd00::1]:3000'] } }), {
    http: { trustedHosts: ['devbox.local:8080', '192.168.1.20', '[fd00::1]:3000'] },
  })
  assert.deepEqual(parseGuardianConfig({ http: { trustedHosts: [] } }), { http: { trustedHosts: [] } })
  assert.deepEqual(parseGuardianConfig({
    models: { task: { provider: 'p', model: 'm' } },
    http: { trustedHosts: ['proxy.test'] },
  }), {
    task: { provider: 'p', model: 'm' },
    http: { trustedHosts: ['proxy.test'] },
  })
  for (const [invalid, path] of [
    [{ models: null }, 'models'],
    [{ models: { task: null } }, 'models.task'],
    [{ http: null }, 'http'],
  ] as const) {
    const error = configError(() => parseGuardianConfig(invalid))
    assert.equal(error.code, 'CONFIG_INVALID')
    assert.equal(error.path, path)
  }
  assert.deepEqual(parseGuardianConfig({ http: {} }), {})

  assert.throws(() => parseGuardianConfig({ http: 'yes' }), /http must be an object/)
  assert.throws(() => parseGuardianConfig({ http: [] }), /http must be an object/)
  assert.throws(() => parseGuardianConfig({ http: { trustedHosts: 'localhost' } }), /trustedHosts must be an array/)
  assert.throws(() => parseGuardianConfig({ http: { trustedHosts: null } }), /trustedHosts must be an array/)
  assert.throws(() => parseGuardianConfig({ http: { trustedHosts: ['localhost'], extra: true } }), /unknown field "extra" in http/)
  assert.throws(() => parseGuardianConfig({ http: { trustedHosts: [42] } }), /trustedHosts\[0\] must be a non-empty/)
  assert.throws(() => parseGuardianConfig({ http: { trustedHosts: [''] } }), /trustedHosts\[0\] must be a non-empty/)
  for (const invalid of [
    ' localhost', 'localhost ', 'http://localhost', 'localhost/path', 'user@localhost',
    'localhost:0', 'localhost:70000', 'localhost:abc', 'localhost:', '::1', '[::1',
  ]) {
    assert.throws(
      () => parseGuardianConfig({ http: { trustedHosts: [invalid] } }),
      /trustedHosts\[0\] must be a host\[:port\] authority/,
      `expected rejection: ${JSON.stringify(invalid)}`,
    )
  }
})

test('apply rejects an invalid http.trustedHosts config at activation', () => {
  const ctx = {
    tools: { register: () => () => {} },
    subagents: {},
    workingDirectory: { get: () => '' },
    webServer: { register: () => () => {} },
    effect: (fn: () => unknown) => fn(),
    provide: () => {},
    get: () => undefined,
  } as unknown as PluginCtx
  assert.throws(() => apply(ctx, { http: { trustedHosts: ['https://bad'] } }), /trustedHosts\[0\]/)
})

test('parseGuardianConfig rejects unknown top-level fields and wrong types with stable codes', () => {
  const unknown = configError(() => parseGuardianConfig({ extra: true }))
  assert.equal(unknown.code, 'CONFIG_INVALID')
  assert.equal(unknown.path, undefined)
  assert.match(unknown.message, /unknown field "extra" at top level/)
  assert.match(unknown.message, /Fields: models, http/)

  for (const invalid of ['free', 42, true, []]) {
    const error = configError(() => parseGuardianConfig(invalid))
    assert.equal(error.code, 'CONFIG_INVALID')
    assert.match(error.message, /guardian config must be an object/)
  }

  const badRole = configError(() => parseGuardianConfig({ models: { helper: { model: 'x' } } }))
  assert.equal(badRole.code, 'CONFIG_INVALID')
  assert.equal(badRole.path, 'models')
  assert.match(badRole.message, /unknown role "helper" in models\. Supported roles: task, auditor\./)

  const badModelField = configError(() => parseGuardianConfig({ models: { task: { temperature: 1 } } }))
  assert.equal(badModelField.code, 'CONFIG_INVALID')
  assert.equal(badModelField.path, 'models.task')
  assert.match(badModelField.message, /unknown field "temperature" in models\.task/)

  const badTokens = configError(() => parseGuardianConfig({ models: { task: { maxTokens: 1.5 } } }))
  assert.equal(badTokens.code, 'CONFIG_INVALID')
  assert.equal(badTokens.path, 'models.task.maxTokens')

  const badHttpField = configError(() => parseGuardianConfig({ http: { extra: true } }))
  assert.equal(badHttpField.code, 'CONFIG_INVALID')
  assert.equal(badHttpField.path, 'http')
  assert.match(badHttpField.message, /unknown field "extra" in http\. Fields: trustedHosts, maxConnectionsPerSession\./)

  const badAuthority = configError(() => parseGuardianConfig({ http: { trustedHosts: ['https://bad'] } }))
  assert.equal(badAuthority.code, 'CONFIG_INVALID')
  assert.equal(badAuthority.path, 'http.trustedHosts[0]')
})

test('assertStrictObject/assertStrictKeys reject wrong types and unknown keys', () => {
  for (const invalid of [null, undefined, 'x', 1, true, []]) {
    const error = configError(() => assertStrictObject(invalid, 'section', ['a']))
    assert.equal(error.code, 'CONFIG_INVALID')
    assert.equal(error.path, 'section')
    assert.match(error.message, /guardian config: section must be an object\./)
  }
  const object = { a: 1 }
  assert.equal(assertStrictObject(object, 'section', ['a']), object)
  assert.deepEqual(assertStrictObject({}, '', ['a']), {})

  const error = configError(() => assertStrictObject({ a: 1, b: 2 }, 'section', ['a']))
  assert.equal(error.code, 'CONFIG_INVALID')
  assert.equal(error.path, 'section')
  assert.match(error.message, /unknown field "b" in section\. Fields: a\./)

  const custom = configError(() => assertStrictKeys(
    { bad: true }, 'policy', ['ok'], { keyKind: 'entry', keysLabel: 'Allowed keys' },
  ))
  assert.equal(custom.code, 'CONFIG_INVALID')
  assert.match(custom.message, /unknown entry "bad" in policy\. Allowed keys: ok\./)

  const top = configError(() => assertStrictObject({ bad: true }, '', ['ok']))
  assert.equal(top.path, undefined)
  assert.match(top.message, /unknown field "bad" at top level\. Fields: ok\./)
})

test('parseAllowedPolicy only allows narrowing the safe default allowed list', () => {
  const base = ['read', 'glob', 'grep']
  assert.deepEqual(parseAllowedPolicy(['read', 'grep'], base, 'tools.allowed'), ['read', 'grep'])
  assert.deepEqual(parseAllowedPolicy([], base, 'tools.allowed'), [])
  assert.deepEqual(parseAllowedPolicy([...base], base, 'tools.allowed'), base)
  // The base list is not mutated.
  assert.deepEqual(base, ['read', 'glob', 'grep'])

  const widened = configError(() => parseAllowedPolicy(['read', 'write'], base, 'tools.allowed'))
  assert.equal(widened.code, 'CONFIG_POLICY_WEAKENING')
  assert.equal(widened.path, 'tools.allowed[1]')
  assert.match(widened.message, /tools\.allowed\[1\] "write" is not in the safe default allowed list/)

  const duplicate = configError(() => parseAllowedPolicy(['read', 'read'], base, 'tools.allowed'))
  assert.equal(duplicate.code, 'CONFIG_INVALID')
  assert.equal(duplicate.path, 'tools.allowed[1]')

  for (const invalid of [[''], ['  '], [42], [null], 'read', null]) {
    const error = configError(() => parseAllowedPolicy(invalid, base, 'tools.allowed'))
    assert.equal(error.code, 'CONFIG_INVALID')
  }
})

test('parseDeniedPolicy only allows expanding the safe default denied list', () => {
  const base = ['pwsh', 'write']
  assert.deepEqual(parseDeniedPolicy(['pwsh', 'write', 'edit'], base, 'tools.denied'), ['pwsh', 'write', 'edit'])
  assert.deepEqual(parseDeniedPolicy(['edit', 'write', 'pwsh'], base, 'tools.denied'), ['edit', 'write', 'pwsh'])
  assert.deepEqual(parseDeniedPolicy([...base], base, 'tools.denied'), base)

  const dropped = configError(() => parseDeniedPolicy(['pwsh'], base, 'tools.denied'))
  assert.equal(dropped.code, 'CONFIG_POLICY_WEAKENING')
  assert.equal(dropped.path, 'tools.denied')
  assert.match(dropped.message, /must keep the safe default denied entry "write"/)

  const empty = configError(() => parseDeniedPolicy([], base, 'tools.denied'))
  assert.equal(empty.code, 'CONFIG_POLICY_WEAKENING')
  assert.equal(empty.path, 'tools.denied')

  const duplicate = configError(() => parseDeniedPolicy(['pwsh', 'write', 'edit', 'edit'], base, 'tools.denied'))
  assert.equal(duplicate.code, 'CONFIG_INVALID')
  assert.equal(duplicate.path, 'tools.denied[3]')

  for (const invalid of [['', 'pwsh', 'write'], [1, 'pwsh', 'write'], 'pwsh,write', undefined]) {
    const error = configError(() => parseDeniedPolicy(invalid, base, 'tools.denied'))
    assert.equal(error.code, 'CONFIG_INVALID')
  }
})

test('parseMonotonicLimit accepts integers in [min, safeDefault] and rejects loosening', () => {
  const defaults = { min: 1, safeDefault: 8 }
  assert.equal(parseMonotonicLimit(8, 'limit', defaults), 8)
  assert.equal(parseMonotonicLimit(1, 'limit', defaults), 1)
  assert.equal(parseMonotonicLimit(4, 'limit', defaults), 4)

  const loosened = configError(() => parseMonotonicLimit(9, 'http.maxConnectionsPerSession', defaults))
  assert.equal(loosened.code, 'CONFIG_POLICY_WEAKENING')
  assert.equal(loosened.path, 'http.maxConnectionsPerSession')
  assert.match(loosened.message, /may only decrease the safe default \(8\); got 9/)

  for (const invalid of [0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY, '4', null, undefined, true]) {
    const error = configError(() => parseMonotonicLimit(invalid, 'limit', defaults))
    assert.equal(error.code, 'CONFIG_INVALID', `expected CONFIG_INVALID for ${String(invalid)}`)
    assert.equal(error.path, 'limit')
  }

  // Custom base defaults are honored (as R08 will do for other limits).
  const depth = { min: 0, safeDefault: 3 }
  assert.equal(parseMonotonicLimit(0, 'limits.maxTaskDepth', depth), 0)
  assert.equal(parseMonotonicLimit(2, 'limits.maxTaskDepth', depth), 2)
  const tooDeep = configError(() => parseMonotonicLimit(4, 'limits.maxTaskDepth', depth))
  assert.equal(tooDeep.code, 'CONFIG_POLICY_WEAKENING')
  assert.equal(tooDeep.path, 'limits.maxTaskDepth')
})

test('http.maxConnectionsPerSession is validated monotonically and is optional', () => {
  assert.deepEqual(parseGuardianConfig({ http: {} }), {})
  for (const value of [1, 2, 8]) {
    assert.deepEqual(parseGuardianConfig({ http: { maxConnectionsPerSession: value } }), {
      http: { maxConnectionsPerSession: value },
    })
  }
  assert.deepEqual(parseGuardianConfig({
    models: { task: { provider: 'p', model: 'm' } },
    http: { trustedHosts: ['proxy.test'], maxConnectionsPerSession: 3 },
  }), {
    task: { provider: 'p', model: 'm' },
    http: { trustedHosts: ['proxy.test'], maxConnectionsPerSession: 3 },
  })

  const weakened = configError(() => parseGuardianConfig({ http: { maxConnectionsPerSession: 9 } }))
  assert.equal(weakened.code, 'CONFIG_POLICY_WEAKENING')
  assert.equal(weakened.path, 'http.maxConnectionsPerSession')

  for (const invalid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '8', null, true, []]) {
    const error = configError(() => parseGuardianConfig({ http: { maxConnectionsPerSession: invalid } }))
    assert.equal(error.code, 'CONFIG_INVALID', `expected CONFIG_INVALID for ${String(invalid)}`)
    assert.equal(error.path, 'http.maxConnectionsPerSession')
  }
})

test('parseGuardianConfig parses optional limits strictly and keeps empty config unchanged', () => {
  assert.deepEqual(parseGuardianConfig({ limits: {} }), {})
  const nullLimits = configError(() => parseGuardianConfig({ limits: null }))
  assert.equal(nullLimits.code, 'CONFIG_INVALID')
  assert.equal(nullLimits.path, 'limits')
  assert.deepEqual(parseGuardianConfig({
    limits: {
      maxTaskDepth: 1,
      taskAgentPreset: 'task-runner',
      taskTools: { allow: ['read', 'grep'], deny: ['write'] },
    },
  }), {
    limits: {
      maxTaskDepth: 1,
      taskAgentPreset: 'task-runner',
      taskTools: { allow: ['read', 'grep'], deny: ['write'] },
    },
  })
  assert.deepEqual(parseGuardianConfig({ limits: { taskAgentPreset: ' custom-preset ' } }), {
    limits: { taskAgentPreset: 'custom-preset' },
  })
  assert.deepEqual(parseGuardianConfig({ limits: { taskTools: {} } }), { limits: { taskTools: {} } })
  // Without limits the parsed config stays exactly as before; maxTaskDepth defaults in the runner.
  assert.deepEqual(parseGuardianConfig({ models: { task: { model: 'm' } } }), { task: { model: 'm' } })
})

test('parseGuardianConfig rejects invalid or weakened limits with coded paths', () => {
  const zero = configError(() => parseGuardianConfig({ limits: { maxTaskDepth: 0 } }))
  assert.equal(zero.code, 'CONFIG_INVALID')
  assert.equal(zero.path, 'limits.maxTaskDepth')
  const deeper = configError(() => parseGuardianConfig({ limits: { maxTaskDepth: 2 } }))
  assert.equal(deeper.code, 'CONFIG_POLICY_WEAKENING')
  assert.equal(deeper.path, 'limits.maxTaskDepth')
  assert.match(deeper.message, /may only decrease the safe default \(1\); got 2/)
  for (const invalid of ['1', 1.5, null, true, []]) {
    const error = configError(() => parseGuardianConfig({ limits: { maxTaskDepth: invalid } }))
    assert.equal(error.code, 'CONFIG_INVALID', `maxTaskDepth=${String(invalid)}`)
    assert.equal(error.path, 'limits.maxTaskDepth')
  }

  const badLimits = configError(() => parseGuardianConfig({ limits: 'x' }))
  assert.equal(badLimits.code, 'CONFIG_INVALID')
  assert.equal(badLimits.path, 'limits')
  assert.match(badLimits.message, /limits must be an object/)
  const unknown = configError(() => parseGuardianConfig({ limits: { maxDepth: 1 } }))
  assert.equal(unknown.code, 'CONFIG_INVALID')
  assert.equal(unknown.path, 'limits')
  assert.match(unknown.message, /unknown field "maxDepth" in limits/)

  for (const invalid of ['', '  ', 42, null]) {
    const error = configError(() => parseGuardianConfig({ limits: { taskAgentPreset: invalid } }))
    assert.equal(error.code, 'CONFIG_INVALID', `taskAgentPreset=${String(invalid)}`)
    assert.equal(error.path, 'limits.taskAgentPreset')
  }
  for (const reserved of ['schopfloor-auditor', ' schopfloor-auditor ']) {
    const error = configError(() => parseGuardianConfig({ limits: { taskAgentPreset: reserved } }))
    assert.equal(error.code, 'CONFIG_INVALID')
    assert.equal(error.path, 'limits.taskAgentPreset')
    assert.match(error.message, /reserved auditor preset/)
  }

  const badTools = configError(() => parseGuardianConfig({ limits: { taskTools: [] } }))
  assert.equal(badTools.code, 'CONFIG_INVALID')
  assert.equal(badTools.path, 'limits.taskTools')
  const unknownTool = configError(() => parseGuardianConfig({ limits: { taskTools: { allow: ['read'], extra: 1 } } }))
  assert.equal(unknownTool.code, 'CONFIG_INVALID')
  assert.equal(unknownTool.path, 'limits.taskTools')
  assert.match(unknownTool.message, /unknown field "extra"/)
  for (const field of ['allow', 'deny'] as const) {
    const notArray = configError(() => parseGuardianConfig({ limits: { taskTools: { [field]: 'read' } } }))
    assert.equal(notArray.code, 'CONFIG_INVALID')
    assert.equal(notArray.path, `limits.taskTools.${field}`)
    for (const invalid of ['', '  ', 42, null]) {
      const error = configError(() => parseGuardianConfig({ limits: { taskTools: { [field]: [invalid] } } }))
      assert.equal(error.code, 'CONFIG_INVALID')
      assert.equal(error.path, `limits.taskTools.${field}[0]`)
    }
    const duplicate = configError(() => parseGuardianConfig({
      limits: { taskTools: { [field]: ['read', ' read '] } },
    }))
    assert.equal(duplicate.code, 'CONFIG_INVALID')
    assert.equal(duplicate.path, `limits.taskTools.${field}[1]`)
    for (const invalidName of ['bad tool', 'read$', 'read,write']) {
      const error = configError(() => parseGuardianConfig({
        limits: { taskTools: { [field]: [invalidName] } },
      }))
      assert.equal(error.code, 'CONFIG_INVALID', `${field}=${invalidName}`)
      assert.equal(error.path, `limits.taskTools.${field}[0]`)
      assert.match(error.message, /not a valid tool name/)
    }
  }
})

test('parseTaskToolPolicy only narrows allow and expands deny relative to an explicit base', () => {
  const base = { allow: ['read', 'glob', 'grep', 'write'], deny: ['pwsh'] }
  assert.deepEqual(parseTaskToolPolicy({ allow: ['read', 'grep'], deny: ['pwsh', 'write'] }, base), {
    allow: ['read', 'grep'], deny: ['pwsh', 'write'],
  })
  assert.deepEqual(parseTaskToolPolicy({ deny: ['pwsh', 'edit'] }, base), {
    allow: ['read', 'glob', 'grep', 'write'], deny: ['pwsh', 'edit'],
  })
  assert.deepEqual(parseTaskToolPolicy({ allow: ['read'] }, base), { allow: ['read'], deny: ['pwsh'] })
  assert.deepEqual(parseTaskToolPolicy({ allow: [] }, base), { allow: [], deny: ['pwsh'] })
  assert.deepEqual(parseTaskToolPolicy({}, base), {
    allow: ['read', 'glob', 'grep', 'write'], deny: ['pwsh'],
  })
  // The explicit base is never mutated.
  assert.deepEqual(base, { allow: ['read', 'glob', 'grep', 'write'], deny: ['pwsh'] })
  // Default base: allow is absent (all tools), deny is empty; any valid narrowing/expansion is accepted.
  assert.deepEqual(parseTaskToolPolicy({ allow: [' read '], deny: ['write'] }), {
    allow: ['read'], deny: ['write'],
  })
  assert.deepEqual(parseTaskToolPolicy({ deny: ['write'] }, {}), { deny: ['write'] })

  const widened = configError(() => parseTaskToolPolicy(
    { allow: ['read', 'subagent'] }, base, 'limits.taskTools',
  ))
  assert.equal(widened.code, 'CONFIG_POLICY_WEAKENING')
  assert.equal(widened.path, 'limits.taskTools.allow[1]')
  assert.match(widened.message, /is not in the parent allowed list; allowed can only be narrowed/)

  const dropped = configError(() => parseTaskToolPolicy(
    { deny: ['edit'] }, base, 'limits.taskTools',
  ))
  assert.equal(dropped.code, 'CONFIG_POLICY_WEAKENING')
  assert.equal(dropped.path, 'limits.taskTools.deny')
  assert.match(dropped.message, /must keep the parent denied entry "pwsh"; denied can only be expanded/)

  const unknown = configError(() => parseTaskToolPolicy({ allow: ['read'], extra: true }, base))
  assert.equal(unknown.code, 'CONFIG_INVALID')
  assert.equal(unknown.path, 'limits.taskTools')
  const duplicate = configError(() => parseTaskToolPolicy({ allow: ['read', 'read'] }, base))
  assert.equal(duplicate.code, 'CONFIG_INVALID')
  assert.equal(duplicate.path, 'limits.taskTools.allow[1]')
  const empty = configError(() => parseTaskToolPolicy({ deny: ['  '] }, base))
  assert.equal(empty.code, 'CONFIG_INVALID')
  assert.equal(empty.path, 'limits.taskTools.deny[0]')
})

test('apply fails activation with a coded ConfigError on weakening or unknown fields', () => {
  const ctx = {
    tools: { register: () => () => {} },
    subagents: {},
    workingDirectory: { get: () => '' },
    webServer: { register: () => () => {} },
    effect: (fn: () => unknown) => fn(),
    provide: () => {},
    get: () => undefined,
  } as unknown as PluginCtx
  const weakening = configError(() => apply(ctx, { http: { maxConnectionsPerSession: 16 } }))
  assert.equal(weakening.code, 'CONFIG_POLICY_WEAKENING')
  assert.equal(weakening.path, 'http.maxConnectionsPerSession')
  const unknown = configError(() => apply(ctx, { unexpected: true }))
  assert.equal(unknown.code, 'CONFIG_INVALID')
})

test('apply rejects reserved auditor preset and weakened maxTaskDepth in limits at activation', () => {
  const ctx = {
    tools: { register: () => () => {} },
    subagents: {},
    workingDirectory: { get: () => '' },
    webServer: { register: () => () => {} },
    effect: (fn: () => unknown) => fn(),
    provide: () => {},
    get: () => undefined,
  } as unknown as PluginCtx
  const preset = configError(() => apply(ctx, { limits: { taskAgentPreset: 'schopfloor-auditor' } }))
  assert.equal(preset.code, 'CONFIG_INVALID')
  assert.equal(preset.path, 'limits.taskAgentPreset')
  const depth = configError(() => apply(ctx, { limits: { maxTaskDepth: 2 } }))
  assert.equal(depth.code, 'CONFIG_POLICY_WEAKENING')
  assert.equal(depth.path, 'limits.maxTaskDepth')
})

test('apply registers the task tool guard only with limits.taskTools and restricts active task children', async () => {
  const root = await mkdtemp(join(tmpdir(), 'guardian-task-guard-'))
  const tools: ToolDefinition[] = []
  let guard: ((exec: { name: string; agent?: { session: { id: string } } }) => string | undefined) | undefined
  let guardRegistrations = 0
  let release!: (value: { output: Array<{ type: string; text: string }>; stopReason: string }) => void
  let activationSpec: { agentPreset?: string } | undefined
  const basePlugins = [{ id: 'persona', name: '@deepseek-ai/dsh-persona' }]
  type DefinitionLike = { id: string; name?: string; description?: string; order?: number; plugins: unknown[] }
  const definitions = new Map<string, { config?: DefinitionLike }>([
    ['standard', { config: { id: 'standard', plugins: basePlugins } }],
  ])
  const presetRegistrations: DefinitionLike[] = []
  const agentPresets = {
    composedPreset: () => 'standard',
    definitions,
    register: async (definition: DefinitionLike) => {
      presetRegistrations.push(definition)
      definitions.set(definition.id, { config: definition })
      return async () => {}
    },
  }
  const ctx = {
    tools: {
      register: (definition: ToolDefinition) => (tools.push(definition), () => {}),
      guard: (fn: typeof guard) => {
        guardRegistrations++
        guard = fn
        return () => {}
      },
    },
    subagents: {
      startActivation: async (spec: { agentPreset?: string }) => {
        activationSpec = spec
        return {
          childId: 'child-1',
          result: new Promise((resolve) => { release = resolve }),
        }
      },
    },
    workingDirectory: { get: () => root },
    webServer: { register: () => () => {} },
    effect: (fn: () => unknown) => fn(),
    provide: () => {},
    get: (name: string) => (name === 'agentPresets' ? agentPresets : undefined),
  } as unknown as PluginCtx

  const plainGuards: unknown[] = []
  const plainTools: ToolDefinition[] = []
  apply({
    ...ctx,
    tools: {
      register: (definition: ToolDefinition) => (plainTools.push(definition), () => {}),
      guard: (fn: unknown) => (plainGuards.push(fn), () => {}),
    },
  } as unknown as PluginCtx, {})
  assert.equal(plainGuards.length, 0)

  apply(ctx, { limits: { taskTools: { allow: ['read', 'grep'], deny: ['write'] } } })
  assert.equal(guardRegistrations, 1)
  assert.ok(guard)
  const exec = { agent: { session: { id: 's1' } }, signal: new AbortController().signal }
  const call = (name: string, args: unknown) => tools.find((t) => t.name === name)!.execute(args as never, exec)
  await call('guardian_init', { text: '1. A' })
  await call('guardian_add_task', { title: 'one', description: 'd', requirementIds: ['R01'] })
  assert.match(activationSpec?.agentPreset ?? '', /^schopfloor-task-[0-9a-f]{16}$/)
  assert.equal(presetRegistrations.length, 1)
  assert.equal(presetRegistrations[0]!.plugins.length, basePlugins.length + 1)
  assert.deepEqual(presetRegistrations[0]!.plugins[0], basePlugins[0])
  assert.deepEqual(presetRegistrations[0]!.plugins[1], {
    id: 'schopfloor-task-tool-guard',
    name: 'dsh-schopfloor/task-tool-guard',
    config: { allow: ['read', 'grep'], deny: ['write'] },
  })
  assert.equal(basePlugins.length, 1)
  const child = { session: { id: 'child-1' } }
  assert.equal(guard!({ name: 'read', agent: child }), undefined)
  assert.equal(guard!({ name: 'grep', agent: child }), undefined)
  assert.match(guard!({ name: 'write', agent: child }) ?? '', /not allowed for this Schopfloor task subagent/)
  assert.match(guard!({ name: 'pwsh', agent: child }) ?? '', /not allowed for this Schopfloor task subagent/)
  assert.equal(guard!({ name: 'write', agent: { session: { id: 's1' } } }), undefined)
  assert.equal(guard!({ name: 'write' }), undefined)
  release({ output: [{ type: 'text', text: 'ok' }], stopReason: 'completed' })
  for (let attempt = 0; attempt < 500 && guard!({ name: 'write', agent: child }) !== undefined; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.equal(guard!({ name: 'write', agent: child }), undefined)
})

test('apply refuses limits.taskTools when DSH tools.guard is unavailable', () => {
  const ctx = {
    tools: { register: () => () => {} },
    subagents: {},
    workingDirectory: { get: () => '' },
    webServer: { register: () => () => {} },
    effect: (fn: () => unknown) => fn(),
    provide: () => {},
    get: () => undefined,
  } as unknown as PluginCtx
  assert.throws(
    () => apply(ctx, { limits: { taskTools: { allow: ['read'] } } }),
    /limits\.taskTools requires DSH tools\.guard support/,
  )
})

test('apply wires http.maxConnectionsPerSession into the registered SSE handler', async () => {
  type Handler = (req: HttpReq, res: HttpRes) => void | Promise<void>
  const routes: Record<string, Handler> = {}
  const ctx = {
    tools: { register: () => () => {} },
    subagents: {},
    workingDirectory: { get: () => '' },
    webServer: { register: (route: { path: string; handler: Handler }) => (routes[route.path] = route.handler, () => {}) },
    effect: (fn: () => unknown) => fn(),
    provide: () => {},
    get: () => undefined,
  } as unknown as PluginCtx
  apply(ctx, { http: { maxConnectionsPerSession: 1 } })
  const events = routes['/guardian/api/events']!
  assert.ok(events)

  const openStream = () => {
    const req = new EventEmitter() as EventEmitter & { url: string; method: string; headers: HttpHeaders }
    req.url = '/guardian/api/events?session=s1'
    req.method = 'GET'
    req.headers = { host: 'localhost' }
    const res = new EventEmitter() as EventEmitter & {
      statusCode: number
      chunks: string[]
      setHeader(name: string, value: string): void
      write(chunk: string): boolean
      end(chunk?: string): void
    }
    res.statusCode = 0
    res.chunks = []
    res.setHeader = () => {}
    res.write = (chunk) => { res.chunks.push(chunk); return true }
    res.end = (chunk) => { if (chunk) res.chunks.push(chunk) }
    return { req, res }
  }

  const first = openStream()
  await events(first.req as unknown as HttpReq, first.res as unknown as HttpRes)
  assert.equal(first.res.statusCode, 200)
  assert.equal(first.res.chunks[0], ': connected\n\n')

  const second = openStream()
  await events(second.req as unknown as HttpReq, second.res as unknown as HttpRes)
  assert.equal(second.res.statusCode, 429)
  const body = JSON.parse(second.res.chunks.join(''))
  assert.equal(body.ok, false)
  assert.equal(body.error.code, 'too-many-connections')
  assert.match(body.error.message, /max 1/)

  first.res.emit('close')
  const third = openStream()
  await events(third.req as unknown as HttpReq, third.res as unknown as HttpRes)
  assert.equal(third.res.statusCode, 200)
  third.res.emit('close')
})

test('apply wires the configured auditor model into guardian_blind_accept', async () => {
  const root = await mkdtemp(join(tmpdir(), 'guardian-config-'))
  const tools: ToolDefinition[] = []
  let request: { agentOptions?: unknown } | undefined
  const ctx = {
    tools: { register: (definition: ToolDefinition) => (tools.push(definition), () => {}) },
    subagents: {
      startActivation: async (spec: { agentOptions?: unknown }) => {
        request = spec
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

test('parseGuardianConfig parses an optional advisory budget and keeps empty configs unchanged', () => {
  assert.deepEqual(parseGuardianConfig(undefined), {})
  assert.deepEqual(parseGuardianConfig({}), {})
  assert.equal(parseGuardianConfig({ budget: {} }).budget, undefined)
  assert.deepEqual(parseGuardianConfig({ budget: { mode: 'advisory', maxRequests: 5, maxTokens: 1000 } }), {
    budget: { mode: 'advisory', maxRequests: 5, maxTokens: 1000 },
  })
  assert.deepEqual(parseGuardianConfig({ budget: { maxRequests: 1 } }), { budget: { maxRequests: 1 } })
  assert.deepEqual(parseGuardianConfig({ budget: { maxTokens: 1_000_000_000 } }), {
    budget: { maxTokens: 1_000_000_000 },
  })
})

test('parseGuardianConfig rejects hard budgets and budget modes other than advisory', () => {
  for (const mode of ['hard', 'strict', '', 1, null, true] as unknown[]) {
    const err = configError(() => parseGuardianConfig({ budget: { mode } }))
    assert.equal(err.code, 'CONFIG_INVALID')
    assert.equal(err.path, 'budget.mode')
    assert.match(err.message, /hard budgets are not supported and are rejected rather than simulated/)
  }
  const err = configError(() => parseGuardianConfig({ budget: { mode: 'hard', maxRequests: 1 } }))
  assert.equal(err.path, 'budget.mode')
})

test('parseGuardianConfig strictly validates budget fields, types and bounds', () => {
  const cases: Array<[unknown, string]> = [
    [{ budget: null }, 'budget'],
    [{ budget: [] }, 'budget'],
    [{ budget: 'advisory' }, 'budget'],
    [{ budget: { unknown: 1 } }, 'budget'],
    [{ budget: { maxRequests: 0 } }, 'budget.maxRequests'],
    [{ budget: { maxRequests: -1 } }, 'budget.maxRequests'],
    [{ budget: { maxRequests: 1.5 } }, 'budget.maxRequests'],
    [{ budget: { maxRequests: '5' } }, 'budget.maxRequests'],
    [{ budget: { maxRequests: 1_000_001 } }, 'budget.maxRequests'],
    [{ budget: { maxRequests: Number.POSITIVE_INFINITY } }, 'budget.maxRequests'],
    [{ budget: { maxTokens: 0 } }, 'budget.maxTokens'],
    [{ budget: { maxTokens: -5 } }, 'budget.maxTokens'],
    [{ budget: { maxTokens: 2.5 } }, 'budget.maxTokens'],
    [{ budget: { maxTokens: '100' } }, 'budget.maxTokens'],
    [{ budget: { maxTokens: 1_000_000_001 } }, 'budget.maxTokens'],
  ]
  for (const [config, path] of cases) {
    const err = configError(() => parseGuardianConfig(config))
    assert.equal(err.code, 'CONFIG_INVALID')
    assert.equal(err.path, path)
  }
})

test('apply rejects budget.mode=hard at activation through ConfigError', () => {
  const ctx = {
    tools: { register: () => () => {} },
    subagents: {},
    workingDirectory: { get: () => '' },
    webServer: { register: () => () => {} },
    effect: (fn: () => unknown) => fn(),
    provide: () => {},
    get: () => undefined,
  } as unknown as PluginCtx
  let thrown: unknown
  try {
    apply(ctx, { budget: { mode: 'hard', maxRequests: 2 } })
  } catch (error) {
    thrown = error
  }
  assert.ok(thrown instanceof ConfigError)
  assert.equal(thrown.code, 'CONFIG_INVALID')
  assert.equal(thrown.path, 'budget.mode')
})

test('apply passes the advisory budget to guardian_status without blocking task start', async () => {
  const root = await mkdtemp(join(tmpdir(), 'guardian-budget-status-'))
  const tools: ToolDefinition[] = []
  let releases: Array<(value: { output: Array<{ type: string; text: string }>; stopReason: string }) => void> = []
  const ctx = {
    tools: { register: (definition: ToolDefinition) => (tools.push(definition), () => {}) },
    subagents: {
      startActivation: async () => ({
        childId: 'child-1',
        result: new Promise((resolve) => { releases.push(resolve) }),
      }),
    },
    workingDirectory: { get: () => root },
    webServer: { register: () => () => {} },
    effect: (fn: () => unknown) => fn(),
    provide: () => {},
    get: () => undefined,
  } as unknown as PluginCtx
  apply(ctx, { budget: { mode: 'advisory', maxRequests: 1, maxTokens: 10 } })
  const exec = { agent: { session: { id: 's1' } }, signal: new AbortController().signal }
  const call = (name: string, args: unknown) => tools.find((t) => t.name === name)!.execute(args as never, exec)
  await call('guardian_init', { text: '1. A' })
  await call('guardian_add_task', { title: 'one', description: 'd', requirementIds: ['R01'] })
  const status = String(await call('guardian_status', { detail: 'full' }))
  assert.match(status, /Budget \(advisory only — never blocks tasks or acceptance\)/)
  assert.match(status, /advisory maxRequests=1 \(not a hard limit\)/)
  assert.match(status, /tokens: unknown \(DSH does not expose exact token usage\)/)
  releases[0]!({ output: [{ type: 'text', text: 'ok' }], stopReason: 'completed' })
  let after = ''
  for (let attempt = 0; attempt < 200; attempt++) {
    after = String(await call('guardian_status', { detail: 'full' }))
    if (/T01 \[done\] one \(1 attempt\(s\)\):/.test(after)) break
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.match(after, /T01 \[done\] one \(1 attempt\(s\)\):/)
})

test('limits.maxConcurrentTasks is strictly validated and may only decrease the safe default', () => {
  assert.deepEqual(parseGuardianConfig({ limits: { maxConcurrentTasks: 2 } }), {
    limits: { maxConcurrentTasks: 2 },
  })
  for (const invalid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '2', null, true, []]) {
    const error = configError(() => parseGuardianConfig({ limits: { maxConcurrentTasks: invalid } }))
    assert.equal(error.code, 'CONFIG_INVALID', `maxConcurrentTasks=${String(invalid)}`)
    assert.equal(error.path, 'limits.maxConcurrentTasks')
  }
  const weakened = configError(() => parseGuardianConfig({ limits: { maxConcurrentTasks: 5 } }))
  assert.equal(weakened.code, 'CONFIG_POLICY_WEAKENING')
  assert.equal(weakened.path, 'limits.maxConcurrentTasks')
  assert.match(weakened.message, /may only decrease the safe default \(4\); got 5/)
})
