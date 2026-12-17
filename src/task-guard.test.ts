import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ConfigError } from './config.js'
import {
  apply, checkTaskPresetTool, inject,
  type TaskGuardCtx,
} from './task-guard.js'
import type { ToolGuardExec } from './dsh.js'

function captureGuard(policy: unknown) {
  let registered: ((exec: ToolGuardExec) => string | undefined) | undefined
  let effectLabel: string | undefined
  const disposers: Array<() => void> = []
  const ctx: TaskGuardCtx = {
    tools: {
      guard: (guard) => {
        registered = guard
        return () => {}
      },
    },
    effect: (fn, label) => {
      effectLabel = label
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return () => {}
    },
  }
  apply(ctx, policy)
  return { guard: registered!, effectLabel, disposers }
}

test('task preset guard denies tools outside allow and inside deny, for any agent in the preset', () => {
  assert.deepEqual(inject, ['tools'])
  const allowDeny = captureGuard({ allow: ['read', 'grep'], deny: ['write'] })
  assert.match(allowDeny.effectLabel ?? '', /task preset tool guard/)
  assert.equal(allowDeny.guard({ name: 'read' }), undefined)
  assert.equal(allowDeny.guard({ name: 'grep', agent: { session: { id: 'child' } } }), undefined)
  assert.match(allowDeny.guard({ name: 'write' }) ?? '', /not allowed for this Schopfloor task subagent/)
  assert.match(allowDeny.guard({ name: 'pwsh' }) ?? '', /not allowed for this Schopfloor task subagent/)
  assert.match(allowDeny.guard({ name: 'guardian_add_task' }) ?? '', /not allowed for this Schopfloor task subagent/)

  // A tool listed in both allow and deny is denied.
  const overlap = captureGuard({ allow: ['read', 'pwsh'], deny: ['pwsh'] })
  assert.equal(overlap.guard({ name: 'read' }), undefined)
  assert.match(overlap.guard({ name: 'pwsh' }) ?? '', /denied for Schopfloor task subagents/)

  // deny alone leaves every other tool available.
  const denyOnly = captureGuard({ deny: ['write', 'edit'] })
  assert.equal(denyOnly.guard({ name: 'read' }), undefined)
  assert.match(denyOnly.guard({ name: 'write' }) ?? '', /denied for Schopfloor task subagents/)
  assert.match(denyOnly.guard({ name: 'edit' }) ?? '', /denied for Schopfloor task subagents/)

  // An empty policy permits everything; an empty allow list permits nothing.
  const empty = captureGuard({})
  assert.equal(empty.guard({ name: 'anything' }), undefined)
  const none = captureGuard({ allow: [] })
  assert.match(none.guard({ name: 'read' }) ?? '', /not allowed for this Schopfloor task subagent/)

  assert.equal(checkTaskPresetTool({ name: 'read' }, { allow: ['read'] }), undefined)
  assert.match(checkTaskPresetTool({ name: 'write' }, { deny: ['write'] }) ?? '', /denied/)
})

test('task preset guard fails closed when tools.guard is unavailable', () => {
  const ctx: TaskGuardCtx = {
    tools: {},
    effect: (fn) => fn(),
  }
  assert.throws(
    () => apply(ctx, { allow: ['read'] }),
    /task-tool-guard requires DSH tools\.guard support/,
  )
  assert.throws(
    () => apply({} as TaskGuardCtx, { allow: ['read'] }),
    /task-tool-guard requires DSH tools\.guard support/,
  )
})

test('task preset guard registers without effect when no effect helper is present', () => {
  let registered: ((exec: ToolGuardExec) => string | undefined) | undefined
  apply({
    tools: {
      guard: (guard) => {
        registered = guard
        return () => {}
      },
    },
  }, { deny: ['pwsh'] })
  assert.ok(registered)
  assert.match(registered({ name: 'pwsh' }) ?? '', /denied for Schopfloor task subagents/)
  assert.equal(registered({ name: 'read' }), undefined)
})

test('task preset guard strictly rejects invalid configuration without registering a guard', () => {
  let registrations = 0
  const ctx: TaskGuardCtx = {
    tools: {
      guard: () => {
        registrations++
        return () => {}
      },
    },
    effect: (fn) => fn(),
  }
  const invalid: unknown[] = [
    undefined,
    null,
    [],
    'read',
    { allow: 'read' },
    { deny: ['read', 'read'] },
    { allow: ['read'], extra: true },
    { allow: ['read', ''] },
    { deny: ['bad tool'] },
  ]
  for (const config of invalid) {
    assert.throws(
      () => apply(ctx, config),
      (error: unknown) => {
        assert.ok(error instanceof ConfigError)
        assert.equal(error.code, 'CONFIG_INVALID')
        return true
      },
      JSON.stringify(config),
    )
  }
  assert.equal(registrations, 0)
})
