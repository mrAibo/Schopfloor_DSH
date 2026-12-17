import type { AgentOptions, SubagentsLike, ToolExec } from './dsh.js'
import type { RoleModels } from './config.js'
import { GuardianError, type RequirementGuardian } from './service.js'
import type { Requirement, Task } from './types.js'
import { AUDITOR_PRESET } from './auditor.js'
import { LIMITS } from './validation.js'

export interface RunResult { ok: boolean; text: string; error?: string }
export interface RunHandle { childId: string; result: Promise<RunResult> }

/** Единственная точка запуска субагентов: сюда позже встают волны и параллелизм. */
export interface TaskRunner {
  /** Задача: инструмент возвращается сразу, родитель получает уведомление DSH о завершении. */
  run(task: Task, prompt: string, exec: ToolExec, cwd?: string): Promise<RunHandle>
  /** Слепая приёмка: инструмент ждёт отчёт. */
  audit(prompt: string, exec: ToolExec, cwd?: string): Promise<RunHandle>
}

const SUMMARY_LIMIT = 600
export const shorten = (text: string, limit = SUMMARY_LIMIT) => (text.length > limit ? text.slice(0, limit - 1) + '…' : text)

export function buildTaskPrompt(task: Task, requirements: Requirement[]): string {
  const reqs = requirements.map((r) => `${r.id}: ${r.text}`).join('\n')
  return [
    `You are a subagent working on one task: ${task.title}`,
    '', 'Task description:', task.description,
    '', 'The requirements this task must satisfy, verbatim:', reqs,
    '', 'Do the work, then reply with a short summary of what you changed and anything you could not satisfy.',
    'Do not edit the requirements manifest or its state file.',
  ].join('\n')
}

/** Аудитор видит только исходный текст и путь проекта; правами его ограничивают пресет и guard. */
export function buildAuditPrompt(sourceText: string, projectRoot: string): string {
  return [
    'You are an independent acceptance reviewer. You know nothing about how the work was carried out.',
    `The project is at: ${projectRoot}`,
    '', 'The original requirements, verbatim:', '<<<', sourceText, '>>>',
    '', 'Inspect the project files and check each requirement against what is really there.',
    'Reply with a list of mismatches: for each, quote the requirement and say what is missing or wrong.',
    'If everything matches, reply exactly: "No mismatches".',
    'Do not modify any files.',
    'The `.dsh/` directory and `guardian_*` tools are unavailable to you.',
  ].join('\n')
}

export function createSpawnRunner(
  subagents: SubagentsLike,
  models: RoleModels = {},
  log?: (message: string) => void,
): TaskRunner {
  const start = async (
    role: 'task' | 'auditor',
    label: string,
    prompt: string,
    exec: ToolExec,
    delivery: 'parent' | 'caller',
    agentPreset?: string,
    agentOptions?: AgentOptions,
    cwd?: string,
  ): Promise<RunHandle> => {
    if (!exec.agent) throw new Error('Starting a subagent requires a calling agent.')
    if (agentOptions) {
      const route = [agentOptions.provider, agentOptions.model].filter(Boolean).join('/') || 'DSH default'
      log?.(`dsh-schopfloor: ${role} subagent model: ${route}`)
    }
    const act = await subagents.startActivation({
      provider: 'spawn', label, signal: exec.signal, delivery,
      request: {
        prompt: [{ type: 'text', text: prompt }],
        parent: exec.agent,
        ...(agentPreset ? { agentPreset } : {}),
        ...(agentOptions ? { agentOptions } : {}),
        ...(cwd ? { cwd } : {}),
      },
    })
    const result = act.result.then((r): RunResult => {
      const text = r.output.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n').trim()
      return r.stopReason === 'completed' ? { ok: true, text } : { ok: false, text, error: r.diagnostic ?? `stopped: ${r.stopReason}` }
    })
    return { childId: act.childId, result }
  }
  return {
    run: (task, prompt, exec, cwd) => start('task', `${task.id} ${task.title}`, prompt, exec, 'parent', undefined, models.task, cwd),
    audit: (prompt, exec, cwd) => start('auditor', 'Blind acceptance', prompt, exec, 'caller', AUDITOR_PRESET, models.auditor, cwd),
  }
}

/**
 * Создаёт задачу с требованиями и запускает субагента. По завершении ставит задаче `done`/`failed`,
 * не меняя статусы требований (G06). При сбое запуска требования возвращаются в `open`.
 */
export async function launchTask(
  guardian: RequirementGuardian, runner: TaskRunner, root: string,
  input: { title: string; description: string; requirementIds: string[] }, exec: ToolExec,
): Promise<Task> {
  const { task, requirements: reqs, promotedIds, manifestCreatedAt } = await guardian.addTaskWithRequirements(root, input)
  guardian.markTaskLive(root, task.id, task.createdAt)
  let handle: RunHandle
  try {
    const state = await guardian.status(root)
    if (!state || state.createdAt !== manifestCreatedAt || !state.tasks.some((t) => t.id === task.id && t.createdAt === task.createdAt))
      throw new Error(`Task ${task.id} was replaced before its subagent started; nothing was launched.`)
    handle = await runner.run(task, buildTaskPrompt(task, reqs), exec, root)
  } catch (e) {
    guardian.releaseTask(root, task.id, task.createdAt)
    await guardian.failTaskStart(
      root, task.id, task.createdAt, shorten(e instanceof Error ? e.message : String(e), LIMITS.taskError), promotedIds,
    ).catch(() => undefined) // Best effort: after replace the old task is gone; the original error must win.
    throw e
  }
  // Результат привязываем к createdAt и task.id, а не только к childId: даже если запись childId не прошла,
  // завершение субагента всё равно должно закрыть задачу. Поздний результат после replace отбрасывается.
  const mine = { createdAt: task.createdAt }
  const donePromise = handle.result
    .then((r) => guardian.updateTask(root, task.id, r.ok
      ? { childId: handle.childId, status: 'done', summary: shorten(r.text) }
      : { childId: handle.childId, status: 'failed', error: r.error ? shorten(r.error, LIMITS.taskError) : undefined, summary: shorten(r.text) }, mine))
    .catch((e: Error) => guardian.updateTask(root, task.id, { childId: handle.childId, status: 'failed', error: shorten(e.message, LIMITS.taskError) }, mine))
    .catch(() => undefined) // если и запись не удалась, задачу подберёт guardian_resume.
    .finally(() => guardian.releaseTask(root, task.id, task.createdAt))
  try {
    return await guardian.updateTask(root, task.id, { childId: handle.childId }, { createdAt: task.createdAt })
  } catch (e) {
    if (e instanceof GuardianError && e.code === 'UNKNOWN_TASK') {
      guardian.releaseTask(root, task.id, task.createdAt)
      throw new Error(
        `Task ${task.id} started subagent ${handle.childId}, but the manifest was replaced before the task could be recorded. Its result will be ignored.`,
        { cause: e },
      )
    }
    void donePromise
    throw e
  }
}

/** Слепая приёмка: ждёт отчёт и сохраняет его; статусы требований не меняет (G06). */
export async function runBlindAcceptance(guardian: RequirementGuardian, runner: TaskRunner, root: string, exec: ToolExec) {
  const state = await guardian.status(root)
  if (!state) return undefined
  const manifestCreatedAt = state.createdAt
  const handle = await runner.audit(buildAuditPrompt(state.sourceText, root), exec, root)
  const r = await handle.result
  const report = shorten(
    r.ok ? (r.text || 'No output returned by acceptance reviewer.') : `Acceptance review failed: ${r.error ?? 'unknown error'}\n${r.text}`.trim(),
    LIMITS.acceptanceReport,
  )
  const entry = { at: new Date().toISOString(), report, childId: handle.childId }
  await guardian.setAcceptance(root, entry, { expectManifestCreatedAt: manifestCreatedAt })
  return { ...entry, ok: r.ok }
}
