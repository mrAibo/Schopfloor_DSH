import type { AgentPresetsRegistryLike, PluginCtx } from './dsh.js'
import { parseGuardianConfig } from './config.js'
import { registerHttp } from './http.js'
import { checkTaskTool, createActiveTaskChildren, createSpawnRunner } from './orchestrator.js'
import { RequirementGuardian } from './service.js'
import { registerTools } from './tools.js'

export const name = '@mraibo/dsh-shopfloor'
// userQuestions — не в списке: берётся через ctx.get при отмене, без него плагин работает, а отмена отклоняется.
export const inject = ['tools', 'subagents', 'workingDirectory', 'webServer']

export function apply(ctx: PluginCtx, config?: unknown): void {
  const guardianConfig = parseGuardianConfig(config)
  const log = ctx.logger ? (message: string) => ctx.logger?.info(message) : undefined
  const guardian = new RequirementGuardian()
  ctx.provide('requirementGuardian', guardian)
  const activeTaskChildren = createActiveTaskChildren()
  const taskTools = guardianConfig.limits?.taskTools
  if (taskTools) {
    if (typeof ctx.tools.guard !== 'function') {
      throw new Error(
        '@mraibo/dsh-shopfloor: limits.taskTools requires DSH tools.guard support; refusing to activate without tool-policy enforcement.',
      )
    }
    ctx.effect(
      () => ctx.tools.guard!((exec) => checkTaskTool(exec, taskTools, activeTaskChildren)),
      '@mraibo/dsh-shopfloor: task tool policy guard',
    )
  }
  // DSH 0.2.3+ registers the `agentPresets` service; when it is missing a task
  // with `limits.taskTools` fails closed in the runner instead of running open.
  const rawAgentPresets = ctx.get('agentPresets')
  const agentPresets = typeof rawAgentPresets === 'object' && rawAgentPresets !== null
    ? rawAgentPresets as AgentPresetsRegistryLike
    : undefined
  const runner = createSpawnRunner(
    ctx.subagents, guardianConfig, log, guardianConfig.limits, activeTaskChildren, agentPresets,
  )
  registerTools(ctx, guardian, runner, guardianConfig.budget, guardianConfig.limits?.maxConcurrentTasks)
  registerHttp(ctx, guardian, {
    trustedHosts: guardianConfig.http?.trustedHosts,
    maxConnectionsPerSession: guardianConfig.http?.maxConnectionsPerSession,
    runner,
  })
}
