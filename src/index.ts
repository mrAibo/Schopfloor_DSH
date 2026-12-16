import type { PluginCtx } from './dsh.js'
import { registerHttp } from './http.js'
import { createSpawnRunner } from './orchestrator.js'
import { RequirementGuardian } from './service.js'
import { registerTools } from './tools.js'

export const name = 'dsh-requirement-guardian'
// userQuestions — не в списке: берётся через ctx.get при отмене, без него плагин работает, а отмена отклоняется.
export const inject = ['tools', 'subagents', 'workingDirectory', 'webServer']

export function apply(ctx: PluginCtx): void {
  const guardian = new RequirementGuardian()
  ctx.provide('requirementGuardian', guardian)
  registerTools(ctx, guardian, createSpawnRunner(ctx.subagents))
  registerHttp(ctx, guardian)
}
