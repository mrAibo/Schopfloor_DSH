import type { PluginCtx, ToolDefinition, ToolExec, UserQuestionsLike } from './dsh.js'
import { DEFAULT_MAX_CONCURRENT_TASKS, type BudgetOptions } from './config.js'
import { launchTask, launchTasks, redactSecrets, runBlindAcceptance, shorten, type TaskRunner } from './orchestrator.js'
import type { RequirementGuardian } from './service.js'
import { findProjectRoot } from './store.js'
import { GuardianError, REQUIREMENT_STATUSES, type AttemptRecord, type GuardianState, type RequirementStatus } from './types.js'
import { validateNote, validateTaskFields } from './validation.js'

export type StatusDetail = 'compact' | 'full'

function clip(value: string, limit: number): string {
  const flat = value.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, Math.max(0, limit - 1))}…` : flat
}

export function formatStatus(state: GuardianState, detail: StatusDetail = 'full'): string {
  const done = state.requirements.filter((r) => r.status === 'done').length
  const active = state.tasks.filter((t) => t.status === 'running')
  const cancelled = state.requirements.filter((r) => r.status === 'cancelled').length
  const lines = [`Progress: ${done} of ${state.requirements.length - cancelled} requirements done${cancelled ? ` (${cancelled} cancelled)` : ''}.`, '']
  if (detail === 'full') {
    for (const r of state.requirements) lines.push(`${r.id} [${r.status}] ${r.text}${r.note ? ` (note: ${r.note})` : ''}`)
  } else {
    for (const r of state.requirements) {
      lines.push(`${r.id} [${r.status}] ${clip(r.text, 160)}${r.note ? ` (note: ${clip(r.note, 80)})` : ''}`)
    }
  }
  lines.push('', active.length ? 'Active tasks:' : 'No active tasks.')
  for (const t of active) lines.push(`${t.id} ${detail === 'full' ? t.title : clip(t.title, 120)} -> ${t.requirementIds.join(', ')}`)
  const others = state.tasks.filter((t) => t.status !== 'running')
  if (others.length) {
    if (detail === 'full') {
      lines.push('', 'Other tasks:')
      for (const t of others) lines.push(`${t.id} [${t.status}] ${t.title}${t.error ? ` — ${t.error}` : ''}`)
    } else {
      const counts = new Map<string, number>()
      for (const t of others) counts.set(t.status, (counts.get(t.status) ?? 0) + 1)
      const summary = [...counts.entries()].map(([status, count]) => `${status}: ${count}`).join(', ')
      lines.push('', `Other tasks: ${others.length} (${summary})`)
      const failed = others.filter((t) => t.status === 'failed')
      for (const t of failed.slice(0, 10)) {
        lines.push(`${t.id} [failed] ${clip(t.title, 120)}${t.error ? ` — ${clip(t.error, 200)}` : ''}`)
      }
      if (failed.length > 10) lines.push(`… and ${failed.length - 10} more failed task(s); use detail:"full".`)
    }
  }
  if (state.acceptance) {
    lines.push(
      '',
      `Last blind acceptance (${state.acceptance.at}):`,
      detail === 'full' ? state.acceptance.report : clip(state.acceptance.report, 300),
    )
  }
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
export function formatStatusReport(state: GuardianState, budget?: BudgetOptions, detail: StatusDetail = 'compact'): string {
  const lines = ['', 'Attempt journal (advisory, sanitized):']
  if (detail === 'full') {
    for (const task of state.tasks) lines.push(...formatAttempts(`${task.id} [${task.status}] ${task.title}`, task.attempts))
    if (state.acceptance) lines.push(...formatAttempts(`Last blind acceptance (${state.acceptance.at})`, state.acceptance.attempts))
  } else {
    const taskAttempts = state.tasks.reduce((sum, task) => sum + (task.attempts?.length ?? 0), 0)
    const acceptanceAttempts = state.acceptance?.attempts?.length ?? 0
    if (taskAttempts + acceptanceAttempts === 0) lines.push('  no attempt records.')
    else lines.push(`  compact view: ${taskAttempts} task attempt(s), ${acceptanceAttempts} acceptance attempt(s); pass detail:"full" to print each record.`)
  }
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
  return `${formatStatus(state, detail)}${lines.join('\n')}`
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

/**
 * Atomic batch variant of {@link decideRequirementStatus}. All ids, statuses and
 * notes are validated up front; cancellations are confirmed in one dialog, and
 * a refusal or any validation error leaves every requirement untouched.
 */
export async function decideRequirementStatuses(
  guardian: RequirementGuardian, root: string,
  updates: Array<{ id: string; status: RequirementStatus; note?: string }>,
  ask: UserQuestionsLike | undefined, exec: ToolExec,
): Promise<{ changed: boolean; message: string }> {
  if (!Array.isArray(updates) || updates.length === 0)
    throw new GuardianError('INVALID_ARGUMENT', 'Parameter "updates" must be a non-empty array.')
  const seen = new Set<string>()
  for (const update of updates) {
    if (!update || typeof update !== 'object' || Array.isArray(update))
      throw new GuardianError('INVALID_ARGUMENT', 'Each update must be an object.')
    if (typeof update.id !== 'string' || update.id.trim() === '')
      throw new GuardianError('INVALID_ARGUMENT', 'Each update needs a non-empty "id".')
    if (seen.has(update.id))
      throw new GuardianError('INVALID_ARGUMENT', `Duplicate requirement ID in updates: ${update.id}.`)
    seen.add(update.id)
    if (!REQUIREMENT_STATUSES.includes(update.status))
      return { changed: false, message: `Invalid status "${update.status}". Use: ${REQUIREMENT_STATUSES.join(', ')}.` }
    validateNote(update.note)
  }
  let expectManifestCreatedAt: string | undefined
  const cancelled = updates.filter((u) => u.status === 'cancelled')
  if (cancelled.length > 0) {
    if (!ask) return { changed: false, message: 'Cancelling a requirement needs the user to confirm in a dialog, but the user-questions service is unavailable. Status unchanged.' }
    const state = await guardian.status(root)
    if (!state) throw new GuardianError('NO_MANIFEST', 'No manifest yet. Call guardian_init first.')
    for (const update of updates) {
      if (!state.requirements.some((r) => r.id === update.id))
        throw new GuardianError('UNKNOWN_REQUIREMENT', `Unknown requirement ID: ${update.id}.`)
    }
    expectManifestCreatedAt = state.createdAt
    const ids = cancelled.map((u) => u.id).join(', ')
    const detail = cancelled.map((u) => {
      const req = state.requirements.find((r) => r.id === u.id)!
      return `${u.id}: ${req.text}`
    }).join('\n')
    const reply = await ask.ask({
      questions: [{
        id: 'cancel',
        question: cancelled.length === 1 ? `Cancel requirement ${ids}?` : `Cancel requirements ${ids}?`,
        detail,
        options: [{ label: 'Yes' }, { label: 'No' }],
        intent: { kind: 'approval', approve: 'Yes', reject: 'No' },
      }],
      agent: exec.agent, signal: exec.signal,
    })
    if (reply.answers.find((a) => a.id === 'cancel')?.selected[0] !== 'Yes') {
      return {
        changed: false,
        message: cancelled.length === 1 ? `The user did not confirm; ${ids} was not cancelled.` : 'The user did not confirm; requirements were not cancelled.',
      }
    }
  }
  const results = await guardian.setRequirementStatuses(root, updates, { expectManifestCreatedAt })
  return {
    changed: true,
    message: results.length === 1
      ? `${results[0]!.id} is now ${results[0]!.status}.`
      : `Updated ${results.length} requirements: ${results.map((r) => `${r.id} is now ${r.status}`).join('; ')}.`,
  }
}

const text = (description: string) => ({ type: 'string', description })

export function registerTools(
  ctx: PluginCtx, guardian: RequirementGuardian, runner: TaskRunner, budget?: BudgetOptions,
  maxConcurrentTasks?: number,
): void {
  const rootOf = (exec: ToolExec): string => {
    if (!exec.agent) throw new GuardianError('INVALID_ARGUMENT', 'Shopfloor tools need a calling agent.')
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
  const statusOrHint = async (root: string, detail: StatusDetail = 'compact') => {
    const s = await guardian.status(root)
    return s ? formatStatusReport(s, budget, detail) : 'No manifest yet. Call guardian_init with the requirements text.'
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
        return `Manifest created with ${s.requirements.length} requirements.\n\n${formatStatus(s, 'compact')}`
      }),
    tool('guardian_add_requirement', 'Append new requirement(s) with the next numbers (status open). Existing requirements, statuses and tasks are untouched.',
      { text: text('New requirement(s) as a list or free text.') }, ['text'],
      async (a, _e, root) => {
        const added = await guardian.addRequirements(root, need(a.text, 'text'))
        return `Added: ${added.map((r) => `${r.id} ${r.text}`).join('; ')}`
      }),
    tool('guardian_status', 'Show the manifest: progress, requirement statuses, active/other tasks, the advisory attempt journal and budget. Compact by default to save tokens; pass detail: "full" for complete requirement texts, task errors/summaries, the acceptance report and every attempt record.',
      { detail: { type: 'string', enum: ['compact', 'full'], description: 'Output detail. Compact (default) trims long texts and summarizes attempts; full prints everything.' } }, [],
      async (a, _e, root) => {
        const detail = a.detail ?? 'compact'
        if (detail !== 'compact' && detail !== 'full')
          throw new GuardianError('INVALID_ARGUMENT', 'Parameter "detail" must be "compact" or "full".')
        return statusOrHint(root, detail)
      }),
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
          if (r.skipped) return `Task ${r.index + 1} not started: ${shorten(redactSecrets(r.error ?? 'cancelled'), 600)}`
          return `Task ${r.index + 1} failed to start: ${shorten(redactSecrets(r.error ?? 'unknown error'), 600)}`
        })
        return `Batch finished (${results.length} task(s)):\n${lines.join('\n')}`
      }),
    tool('guardian_update_requirement', 'Set one requirement status with {id, status, note?}, or apply several decisions atomically with {updates: [{id, status, note?}]}. As the agent you change statuses only through this tool; the user can also mark a requirement done explicitly in the sidebar. Finished tasks and acceptance reports never change statuses. Cancelling any requirement needs the user to confirm in a dialog.',
      {
        id: text('Requirement ID, e.g. R02. Use this single form with status/note, or use "updates".'),
        status: { type: 'string', enum: [...REQUIREMENT_STATUSES], description: 'New status.' },
        note: text('Optional note.'),
        updates: {
          type: 'array', minItems: 1, maxItems: 100,
          description: 'Several requirement decisions applied atomically in one write: [{ id, status, note? }]. Do not combine with id/status/note. Cancelling any requirement still asks the user to confirm.',
          items: {
            type: 'object',
            properties: {
              id: text('Requirement ID, e.g. R02.'),
              status: { type: 'string', enum: [...REQUIREMENT_STATUSES], description: 'New status.' },
              note: text('Optional note.'),
            },
            required: ['id', 'status'],
            additionalProperties: false,
          },
        },
      }, [],
      async (a, exec, root) => {
        const hasBatch = a.updates !== undefined
        const hasSingle = a.id !== undefined || a.status !== undefined || a.note !== undefined
        if (hasBatch && hasSingle) throw new GuardianError('INVALID_ARGUMENT', 'Use either "updates" or "id"/"status"/"note", not both.')
        if (hasBatch) {
          if (!Array.isArray(a.updates) || a.updates.length === 0)
            throw new GuardianError('INVALID_ARGUMENT', 'Parameter "updates" must be a non-empty array.')
          if (a.updates.length > 100)
            throw new GuardianError('INVALID_ARGUMENT', 'At most 100 requirement updates may be applied at once.')
          const updates = a.updates.map((raw: unknown, index: number) => {
            if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
              throw new GuardianError('INVALID_ARGUMENT', `Update ${index + 1}: must be an object.`)
            const record = raw as Record<string, unknown>
            for (const key of Object.keys(record)) {
              if (key !== 'id' && key !== 'status' && key !== 'note')
                throw new GuardianError('INVALID_ARGUMENT', `Update ${index + 1}: unknown field: ${key}.`)
            }
            return {
              id: need(record.id, `updates[${index}].id`),
              status: need(record.status, `updates[${index}].status`) as RequirementStatus,
              note: record.note === undefined ? undefined : need(record.note, `updates[${index}].note`),
            }
          })
          return (await decideRequirementStatuses(guardian, root, updates, ctx.get('userQuestions') as UserQuestionsLike | undefined, exec)).message
        }
        if (a.id === undefined || a.status === undefined)
          throw new GuardianError('INVALID_ARGUMENT', 'Parameter "id" and "status" are required when "updates" is not provided.')
        return (await decideRequirementStatus(
          guardian, root,
          { id: need(a.id, 'id'), status: need(a.status, 'status') as RequirementStatus, note: a.note === undefined ? undefined : need(a.note, 'note') },
          ctx.get('userQuestions') as UserQuestionsLike | undefined, exec,
        )).message
      }),
    tool('guardian_blind_accept', 'Start a blind acceptance review: before and independently of the reviewer, a deterministic evidence gate checks all declared artifacts on disk and the result is included in the reviewer prompt and stored in acceptance evidence. A fresh subagent in the read-only shopfloor-auditor preset gets the original requirements text, the project path, declared artifacts and acceptance criteria, and reports mismatches. If the deterministic check fails, the stored report explicitly shows the failure even if the reviewer answers "No mismatches". Its rights are limited to read, glob and grep inside the project (no .dsh/, no edits, no guardian_* tools). Waits for the report; it changes no statuses.', {}, [],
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
  for (const def of defs) ctx.effect(() => ctx.tools.register(def), `@mraibo/dsh-shopfloor: ${def.name}`)
}
