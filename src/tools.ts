import type { PluginCtx, ToolDefinition, ToolExec, UserQuestionsLike } from './dsh.js'
import { DEFAULT_MAX_CONCURRENT_TASKS, type BudgetOptions } from './config.js'
import { launchTask, launchTasks, redactSecrets, runBlindAcceptance, shorten, type TaskRunner } from './orchestrator.js'
import type { RequirementGuardian } from './service.js'
import { findProjectRoot } from './store.js'
import { GuardianError, REQUIREMENT_STATUSES, type AttemptRecord, type GuardianState, type RequirementStatus } from './types.js'
import { validateTaskFields } from './validation.js'

export function formatStatus(state: GuardianState): string {
  const done = state.requirements.filter((r) => r.status === 'done').length
  const active = state.tasks.filter((t) => t.status === 'running')
  const lines = [`Progress: ${done} of ${state.requirements.length} requirements done.`, '']
  for (const r of state.requirements) lines.push(`${r.id} [${r.status}] ${r.text}${r.note ? ` (note: ${r.note})` : ''}`)
  lines.push('', active.length ? 'Active tasks:' : 'No active tasks.')
  for (const t of active) lines.push(`${t.id} ${t.title} -> ${t.requirementIds.join(', ')}`)
  const others = state.tasks.filter((t) => t.status !== 'running')
  if (others.length) {
    lines.push('', 'Other tasks:')
    for (const t of others) lines.push(`${t.id} [${t.status}] ${t.title}${t.error ? ` — ${t.error}` : ''}`)
  }
  if (state.acceptance) lines.push('', `Last blind acceptance (${state.acceptance.at}):`, state.acceptance.report)
  return lines.join('\n')
}

function formatAttempts(label: string, attempts: AttemptRecord[] | undefined): string[] {
  if (!attempts || attempts.length === 0) return [`${label}: no attempt records.`]
  const lines = [`${label} (${attempts.length} attempt(s)):`]
  attempts.forEach((attempt, index) => {
    const parts = [
      `#${index + 1}`, `role=${attempt.role}`, `at=${redactSecrets(attempt.at)}`,
      `classification=${attempt.classification}`, `fallback=${attempt.fallback}`,
      ...(attempt.slot !== undefined ? [`slot=${redactSecrets(attempt.slot)}`] : []),
      ...(attempt.provider !== undefined ? [`provider=${redactSecrets(attempt.provider)}`] : []),
      ...(attempt.model !== undefined ? [`model=${redactSecrets(attempt.model)}`] : []),
      ...(attempt.reasoningEffort !== undefined ? [`reasoningEffort=${redactSecrets(attempt.reasoningEffort)}`] : []),
      ...(attempt.maxTokens !== undefined ? [`maxTokens=${attempt.maxTokens}`] : []),
      ...(attempt.fallbackReason !== undefined ? [`fallbackReason=${redactSecrets(attempt.fallbackReason)}`] : []),
    ]
    lines.push(`  ${parts.join(' ')}`)
  })
  return lines
}

/**
 * Status for guardian_status: the classic summary plus the sanitized attempt
 * journal and advisory budget counters. Budgets never block work and token
 * usage is reported as unknown because DSH does not expose exact usage.
 */
export function formatStatusReport(state: GuardianState, budget?: BudgetOptions): string {
  const lines = ['', 'Attempt journal (advisory, sanitized):']
  for (const task of state.tasks) lines.push(...formatAttempts(`${task.id} [${task.status}] ${task.title}`, task.attempts))
  if (state.acceptance) lines.push(...formatAttempts(`Last blind acceptance (${state.acceptance.at})`, state.acceptance.attempts))
  lines.push('', 'Budget (advisory only — never blocks tasks or acceptance):')
  if (!budget) {
    lines.push('  not configured.')
  } else {
    const recorded = state.tasks.reduce((sum, task) => sum + (task.attempts?.length ?? 0), 0)
      + (state.acceptance?.attempts?.length ?? 0)
    lines.push(
      `  requests: ${recorded} recorded attempt(s)${budget.maxRequests !== undefined ? `; advisory maxRequests=${budget.maxRequests} (not a hard limit)` : '; advisory maxRequests not set'}`,
    )
    lines.push(
      `  tokens: unknown (DSH does not expose exact token usage)${budget.maxTokens !== undefined ? `; advisory maxTokens=${budget.maxTokens} (not a hard limit)` : '; advisory maxTokens not set'}`,
    )
  }
  return `${formatStatus(state)}${lines.join('\n')}`
}

/**
 * Смена статуса требования. `cancelled` — только после «да» пользователя в диалоге DSH
 * (намерение `approval`); без сервиса вопросов, при «нет» или пропуске статус не меняется.
 */
export async function decideRequirementStatus(
  guardian: RequirementGuardian, root: string,
  args: { id: string; status: RequirementStatus; note?: string },
  ask: UserQuestionsLike | undefined, exec: ToolExec,
): Promise<{ changed: boolean; message: string }> {
  if (!REQUIREMENT_STATUSES.includes(args.status)) return { changed: false, message: `Invalid status "${args.status}". Use: ${REQUIREMENT_STATUSES.join(', ')}.` }
  let expectManifestCreatedAt: string | undefined
  if (args.status === 'cancelled') {
    if (!ask) return { changed: false, message: 'Cancelling a requirement needs the user to confirm in a dialog, but the user-questions service is unavailable. Status unchanged.' }
    const state = await guardian.status(root)
    if (!state) throw new GuardianError('NO_MANIFEST', 'No manifest yet. Call guardian_init first.')
    const req = state.requirements.find((r) => r.id === args.id)
    if (!req) throw new GuardianError('UNKNOWN_REQUIREMENT', `Unknown requirement ID: ${args.id}.`)
    expectManifestCreatedAt = state.createdAt
    const reply = await ask.ask({
      questions: [{
        id: 'cancel', question: `Cancel requirement ${args.id}?`, detail: req.text,
        options: [{ label: 'Yes' }, { label: 'No' }],
        intent: { kind: 'approval', approve: 'Yes', reject: 'No' },
      }],
      agent: exec.agent, signal: exec.signal,
    })
    if (reply.answers.find((a) => a.id === 'cancel')?.selected[0] !== 'Yes') return { changed: false, message: `The user did not confirm; ${args.id} was not cancelled.` }
  }
  const r = await guardian.setRequirementStatus(root, args.id, args.status, args.note, { expectManifestCreatedAt })
  return { changed: true, message: `${r.id} is now ${r.status}.` }
}

const text = (description: string) => ({ type: 'string', description })

export function registerTools(
  ctx: PluginCtx, guardian: RequirementGuardian, runner: TaskRunner, budget?: BudgetOptions,
  maxConcurrentTasks?: number,
): void {
  const rootOf = (exec: ToolExec): string => {
    if (!exec.agent) throw new GuardianError('INVALID_ARGUMENT', 'Schopfloor tools need a calling agent.')
    const root = findProjectRoot(ctx.workingDirectory.get(exec.agent.session))
    guardian.rememberSession(exec.agent.session.id, root)
    return root
  }
  const tool = (
    name: string, description: string, props: Record<string, unknown>, required: string[],
    run: (args: any, exec: ToolExec, root: string) => Promise<string>,
  ): ToolDefinition => {
    const allowed = new Set(Object.keys(props))
    return {
      name, description,
      parameters: { type: 'object', properties: props, additionalProperties: false, ...(required.length ? { required } : {}) },
      output: { schema: {}, render: (_a, v) => [{ type: 'text', text: String(v) }] },
      execute: async (rawArgs, exec) => {
        const args = rawArgs ?? {}
        if (typeof args !== 'object' || Array.isArray(args)) {
          throw new GuardianError('INVALID_ARGUMENT', 'Tool arguments must be an object.')
        }
        for (const key of Object.keys(args)) {
          if (!allowed.has(key)) throw new GuardianError('INVALID_ARGUMENT', `Unknown argument: ${key}.`)
        }
        return run(args, exec, rootOf(exec))
      },
    }
  }
  const need = (v: unknown, name: string): string => {
    if (typeof v !== 'string') throw new GuardianError('INVALID_ARGUMENT', `Parameter "${name}" must be a string.`)
    return v
  }
  const needNonEmpty = (v: unknown, name: string): string => {
    const s = need(v, name).trim()
    if (!s) throw new GuardianError('INVALID_ARGUMENT', `Parameter "${name}" must not be empty.`)
    return s
  }
  const statusOrHint = async (root: string) => {
    const s = await guardian.status(root)
    return s ? formatStatusReport(s, budget) : 'No manifest yet. Call guardian_init with the requirements text.'
  }

  const taskProperties = {
    title: text('Short task title.'),
    description: text('What the subagent must do.'),
    requirementIds: { type: 'array', items: { type: 'string' }, description: 'Requirement IDs, e.g. ["R01","R03"].' },
    artifacts: {
      type: 'array', items: { type: 'string' },
      description: 'Optional project-relative file paths the task must produce, e.g. ["src/feature.ts","test/feature.test.ts"]. Not absolute, no drive letters, no empty/"."/".."/".dsh" path segments, no duplicates. Fixed at creation.',
    },
    acceptance: {
      type: 'array', items: { type: 'string' },
      description: 'Optional acceptance criteria the result must satisfy (each non-empty after trim, no duplicates). Shown verbatim to the subagent. Fixed at creation.',
    },
  } as const
  const batchLimit = 16
  const concurrency = Math.max(1, Math.min(maxConcurrentTasks ?? DEFAULT_MAX_CONCURRENT_TASKS, DEFAULT_MAX_CONCURRENT_TASKS))

  const defs: ToolDefinition[] = [
    tool('guardian_init', 'Create the numbered requirements manifest from the user\'s requirements text (a list or free text). Refuses if a manifest exists unless replace is true (the old one is archived).',
      { text: text('The requirements, verbatim as the user gave them.'), replace: { type: 'boolean', description: 'Replace an existing manifest (it is archived first).' } }, ['text'],
      async (a, _e, root) => {
        const s = await guardian.init(root, need(a.text, 'text'), { replace: a.replace === true })
        return `Manifest created with ${s.requirements.length} requirements.\n\n${formatStatus(s)}`
      }),
    tool('guardian_add_requirement', 'Append new requirement(s) with the next numbers (status open). Existing requirements, statuses and tasks are untouched.',
      { text: text('New requirement(s) as a list or free text.') }, ['text'],
      async (a, _e, root) => {
        const added = await guardian.addRequirements(root, need(a.text, 'text'))
        return `Added: ${added.map((r) => `${r.id} ${r.text}`).join('; ')}`
      }),
    tool('guardian_status', 'Show the manifest: progress, every requirement with its status, active tasks.', {}, [], (_a, _e, root) => statusOrHint(root)),
    tool('guardian_add_task', 'Create a task bound to one or more open/in-progress requirement IDs and run it in an isolated subagent that sees only the task description, those requirements and the task\'s declared artifacts and acceptance criteria. Duplicate IDs, unknown IDs and requirements already done or cancelled are rejected. When the task finishes, a deterministic evidence gate checks that every declared artifact exists inside the project root as a regular, readable, non-empty file outside .dsh; if the check fails the task becomes failed with the failures listed in its error and evidence, not done. You are notified when it finishes; then mark requirements done yourself with guardian_update_requirement.',
      taskProperties, ['title', 'description', 'requirementIds'],
      async (a, exec, root) => {
        if (!Array.isArray(a.requirementIds) || a.requirementIds.some((x: unknown) => typeof x !== 'string')) throw new Error('Parameter "requirementIds" must be an array of strings.')
        const t = await launchTask(guardian, runner, root, {
          title: needNonEmpty(a.title, 'title'), description: needNonEmpty(a.description, 'description'),
          requirementIds: a.requirementIds, artifacts: a.artifacts, acceptance: a.acceptance,
        }, exec)
        return `Task ${t.id} started in subagent ${t.childId ?? '?'} for ${t.requirementIds.join(', ')}. You will be notified when it finishes.`
      }),
    tool('guardian_add_tasks', `Start several independent tasks in parallel and wait until all finish. Launches at most ${concurrency} subagents at once (limits.maxConcurrentTasks), then writes every task result. Use it when tasks touch disjoint files or areas; do not batch tasks that edit the same files, because they share one workspace. Each task has the same contract and evidence gate as guardian_add_task. Requirements are not marked done automatically.`,
      {
        tasks: {
          type: 'array', minItems: 1, maxItems: batchLimit,
          description: `Independent tasks to run in parallel (maximum ${batchLimit}).`,
          items: {
            type: 'object',
            properties: taskProperties,
            required: ['title', 'description', 'requirementIds'],
            additionalProperties: false,
          },
        },
      }, ['tasks'],
      async (a, exec, root) => {
        if (!Array.isArray(a.tasks) || a.tasks.length === 0) throw new GuardianError('INVALID_ARGUMENT', 'Parameter "tasks" must be a non-empty array.')
        if (a.tasks.length > batchLimit) throw new GuardianError('INVALID_ARGUMENT', `At most ${batchLimit} tasks may be started in one batch.`)
        const inputs = a.tasks.map((raw: unknown, index: number) => {
          if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
            throw new GuardianError('INVALID_ARGUMENT', `Task ${index + 1}: task input must be an object.`)
          }
          const rawRecord = raw as Record<string, unknown>
          for (const key of Object.keys(rawRecord)) {
            if (!(key in taskProperties) && key !== 'attempts') {
              throw new GuardianError('INVALID_ARGUMENT', `Task ${index + 1}: unknown task field: ${key}.`)
            }
          }
          try {
            return validateTaskFields(rawRecord)
          } catch (e) {
            throw new GuardianError('INVALID_ARGUMENT', `Task ${index + 1}: ${e instanceof Error ? e.message : String(e)}`)
          }
        })
        const results = await launchTasks(guardian, runner, root, inputs, exec, { concurrency })
        const lines = results.map((r) => {
          if (r.ok && r.task) {
            const t = r.task
            const detail = t.error ? ` — ${shorten(redactSecrets(t.error), 600)}` : t.summary ? ` — ${shorten(redactSecrets(t.summary), 600)}` : ''
            return `${t.id} [${t.status}] ${t.title} -> ${t.requirementIds.join(', ')}${detail}`
          }
          return `Task ${r.index + 1} failed to start: ${shorten(redactSecrets(r.error ?? 'unknown error'), 600)}`
        })
        return `Batch finished (${results.length} task(s)):\n${lines.join('\n')}`
      }),
    tool('guardian_update_requirement', 'Set a requirement status: open, in-progress, done or cancelled. Only you change statuses; finished tasks and acceptance reports never do. cancelled needs the user to confirm in a dialog.',
      { id: text('Requirement ID, e.g. R02.'), status: { type: 'string', enum: [...REQUIREMENT_STATUSES], description: 'New status.' }, note: text('Optional note.') }, ['id', 'status'],
      async (a, exec, root) => (await decideRequirementStatus(guardian, root, { id: need(a.id, 'id'), status: a.status, note: a.note === undefined ? undefined : need(a.note, 'note') }, ctx.get('userQuestions') as UserQuestionsLike | undefined, exec)).message),
    tool('guardian_blind_accept', 'Start a blind acceptance review: before and independently of the reviewer, a deterministic evidence gate checks all declared artifacts on disk and the result is included in the reviewer prompt and stored in acceptance evidence. A fresh subagent in the read-only schopfloor-auditor preset gets the original requirements text, the project path, declared artifacts and acceptance criteria, and reports mismatches. If the deterministic check fails, the stored report explicitly shows the failure even if the reviewer answers "No mismatches". Its rights are limited to read, glob and grep inside the project (no .dsh/, no edits, no guardian_* tools). Waits for the report; it changes no statuses.', {}, [],
      async (_a, exec, root) => {
        const r = await runBlindAcceptance(guardian, runner, root, exec)
        return r ? `Blind acceptance report:\n${r.report}` : 'No manifest yet. Call guardian_init first.'
      }),
    tool('guardian_resume', 'Reload the manifest from disk after a crash or restart. Running tasks without a live subagent in this process are marked interrupted; still-running tasks stay running.', {}, [],
      async (_a, _e, root) => {
        const r = await guardian.resume(root)
        if (!r) return 'No manifest yet. Call guardian_init with the requirements text.'
        const lost = r.interrupted.length ? `\n\nInterrupted tasks (their subagents were lost; re-run if needed): ${r.interrupted.map((t) => `${t.id} ${t.title}`).join('; ')}` : ''
        const alive = r.live.length ? `\n\nStill running (live subagents in this process): ${r.live.map((t) => `${t.id} ${t.title}`).join('; ')}` : ''
        return formatStatus(r.state) + alive + lost
      }),
  ]
  for (const def of defs) ctx.effect(() => ctx.tools.register(def), `dsh-schopfloor: ${def.name}`)
}
