import type { ToolGuardExec } from './dsh.js'
import { parseTaskToolPolicy, type TaskToolPolicy } from './config.js'

/** Plugin dependency: the DSH tool service with the monotonic guard hook. */
export const inject = ['tools']

export interface TaskGuardCtx {
  tools: {
    guard?(guard: (exec: ToolGuardExec) => string | undefined): () => void
  }
  effect?(fn: () => (() => void) | void, label?: string): unknown
}

/**
 * Task-preset tool policy guard. Unlike the root task guard in `src/index.ts`,
 * this predicate is mounted inside the dynamic task agent preset, so every
 * agent launched in that preset is restricted unconditionally: a tool outside
 * `allow` (when set) or inside `deny` is rejected. The policy is validated
 * strictly by `parseTaskToolPolicy` before registering anything.
 */
export function checkTaskPresetTool(exec: Pick<ToolGuardExec, 'name'>, policy: TaskToolPolicy): string | undefined {
  if (policy.allow !== undefined && !policy.allow.includes(exec.name)) {
    return `tool "${exec.name}" is not allowed for this Shopfloor task subagent.`
  }
  if (policy.deny !== undefined && policy.deny.includes(exec.name)) {
    return `tool "${exec.name}" is denied for Shopfloor task subagents.`
  }
  return undefined
}

export function apply(ctx: TaskGuardCtx, config?: unknown): void {
  const policy = parseTaskToolPolicy(config, {}, 'task-tool-guard')
  if (typeof ctx.tools?.guard !== 'function') {
    throw new Error(
      '@mraibo/dsh-shopfloor: task-tool-guard requires DSH tools.guard support; refusing to activate without tool-policy enforcement.',
    )
  }
  const register = (): (() => void) => ctx.tools.guard!((exec) => checkTaskPresetTool(exec, policy))
  if (typeof ctx.effect === 'function') {
    ctx.effect(register, '@mraibo/dsh-shopfloor: task preset tool guard')
  } else {
    register()
  }
}
