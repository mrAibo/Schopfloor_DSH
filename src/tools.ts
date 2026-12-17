import type { PluginCtx, ToolDefinition, ToolExec, UserQuestionsLike } from './dsh.js'
import { launchTask, runBlindAcceptance, type TaskRunner } from './orchestrator.js'
import type { RequirementGuardian } from './service.js'
import { findProjectRoot } from './store.js'
import { GuardianError, REQUIREMENT_STATUSES, type GuardianState, type RequirementStatus } from './types.js'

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

export function registerTools(ctx: PluginCtx, guardian: RequirementGuardian, runner: TaskRunner): void {
  const rootOf = (exec: ToolExec): string => {
    if (!exec.agent) throw new GuardianError('INVALID_ARGUMENT', 'Schopfloor tools need a calling agent.')
    const root = findProjectRoot(ctx.workingDirectory.get(exec.agent.session))
    guardian.rememberSession(exec.agent.session.id, root)
    return root
  }
  const tool = (
    name: string, description: string, props: Record<string, unknown>, required: string[],
    run: (args: any, exec: ToolExec, root: string) => Promise<string>,
  ): ToolDefinition => ({
    name, description,
    parameters: { type: 'object', properties: props, ...(required.length ? { required } : {}) },
    output: { schema: {}, render: (_a, v) => [{ type: 'text', text: String(v) }] },
    execute: (args, exec) => run(args ?? {}, exec, rootOf(exec)),
  })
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
    return s ? formatStatus(s) : 'No manifest yet. Call guardian_init with the requirements text.'
  }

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
    tool('guardian_add_task', 'Create a task bound to one or more open/in-progress requirement IDs and run it in an isolated subagent that sees only the task description and those requirements. Duplicate IDs, unknown IDs and requirements already done or cancelled are rejected. You are notified when it finishes; then mark requirements done yourself with guardian_update_requirement.',
      { title: text('Short task title.'), description: text('What the subagent must do.'), requirementIds: { type: 'array', items: { type: 'string' }, description: 'Requirement IDs, e.g. ["R01","R03"].' } }, ['title', 'description', 'requirementIds'],
      async (a, exec, root) => {
        if (!Array.isArray(a.requirementIds) || a.requirementIds.some((x: unknown) => typeof x !== 'string')) throw new Error('Parameter "requirementIds" must be an array of strings.')
        const t = await launchTask(guardian, runner, root, { title: needNonEmpty(a.title, 'title'), description: needNonEmpty(a.description, 'description'), requirementIds: a.requirementIds }, exec)
        return `Task ${t.id} started in subagent ${t.childId ?? '?'} for ${t.requirementIds.join(', ')}. You will be notified when it finishes.`
      }),
    tool('guardian_update_requirement', 'Set a requirement status: open, in-progress, done or cancelled. Only you change statuses; finished tasks and acceptance reports never do. cancelled needs the user to confirm in a dialog.',
      { id: text('Requirement ID, e.g. R02.'), status: { type: 'string', enum: [...REQUIREMENT_STATUSES], description: 'New status.' }, note: text('Optional note.') }, ['id', 'status'],
      async (a, exec, root) => (await decideRequirementStatus(guardian, root, { id: need(a.id, 'id'), status: a.status, note: a.note === undefined ? undefined : need(a.note, 'note') }, ctx.get('userQuestions') as UserQuestionsLike | undefined, exec)).message),
    tool('guardian_blind_accept', 'Start a blind acceptance review: a fresh subagent in the read-only schopfloor-auditor preset gets only the original requirements text and the project path, and reports mismatches. Its rights are limited to read, glob and grep inside the project (no .dsh/, no edits, no guardian_* tools). Waits for the report; it changes no statuses.', {}, [],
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
