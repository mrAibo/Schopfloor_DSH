import type { AgentOptions, SubagentsLike, ToolExec } from './dsh.js'
import type { RoleModels } from './config.js'
import type { RequirementGuardian } from './service.js'
import type { Requirement, Task } from './types.js'
import { AUDITOR_PRESET } from './auditor.js'
import { LIMITS } from './validation.js'

export interface RunResult { ok: boolean; text: string; error?: string }
export interface RunHandle { childId: string; result: Promise<RunResult> }

/** Единственная точка запуска субагентов: сюда позже встают волны и параллелизм. */
export interface TaskRunner {
  /** Задача: инструмент возвращается сразу, родитель получает уведомление DSH о завершении. */
  run(task: Task, prompt: string, exec: ToolExec): Promise<RunHandle>
  /** Слепая приёмка: инструмент ждёт отчёт. */
  audit(prompt: string, exec: ToolExec): Promise<RunHandle>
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
  ): Promise<RunHandle> => {
    if (!exec.agent) throw new Error('Starting a subagent requires a calling agent.')
    if (agentOptions) {
      const route = [agentOptions.provider, agentOptions.model].filter(Boolean).join('/') || 'DSH default'
      log?.(`dsh-requirement-guardian: ${role} subagent model: ${route}`)
    }
    const act = await subagents.startActivation({
      provider: 'spawn', label, signal: exec.signal, delivery,
      request: {
        prompt: [{ type: 'text', text: prompt }],
        parent: exec.agent,
        ...(agentPreset ? { agentPreset } : {}),
        ...(agentOptions ? { agentOptions } : {}),
      },
    })
    const result = act.result.then((r): RunResult => {
      const text = r.output.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n').trim()
      return r.stopReason === 'completed' ? { ok: true, text } : { ok: false, text, error: r.diagnostic ?? `stopped: ${r.stopReason}` }
    })
    return { childId: act.childId, result }
  }
  return {
    run: (task, prompt, exec) => start('task', `${task.id} ${task.title}`, prompt, exec, 'parent', undefined, models.task),
    audit: (prompt, exec) => start('auditor', 'Blind acceptance', prompt, exec, 'caller', AUDITOR_PRESET, models.auditor),
  }
}

/**
 * Создаёт задачу, запускает субагента и только после успешного старта переводит её `open`-требования
 * в `in-progress`. По завершении ставит задаче `done`/`failed`, статусы требований не меняет (G06).
 */
export async function launchTask(
  guardian: RequirementGuardian, runner: TaskRunner, root: string,
  input: { title: string; description: string; requirementIds: string[] }, exec: ToolExec,
): Promise<Task> {
  const task = await guardian.addTask(root, input, { markRequirements: false })
  guardian.markTaskLive(root, task.id, task.createdAt)
  let handle: RunHandle | undefined
  try {
    const state = await guardian.status(root)
    if (!state || !state.tasks.some((t) => t.id === task.id && t.createdAt === task.createdAt))
      throw new Error(`Task ${task.id} was replaced before its subagent started; nothing was launched.`)
    const reqs = state.requirements.filter((r) => task.requirementIds.includes(r.id))
    handle = await runner.run(task, buildTaskPrompt(task, reqs), exec)
    // Attach a handler immediately: the subagent is already live even if linking its childId fails.
    void handle.result.catch(() => undefined)
    let withChild: Task
    try {
      withChild = await guardian.startTask(root, task.id, handle.childId, { createdAt: task.createdAt })
    } catch (e) {
      if ((e as { code?: string }).code === 'UNKNOWN_TASK') {
        throw new Error(
          `Task ${task.id} started subagent ${handle.childId}, but the manifest was replaced before the task could be recorded. Its result will be ignored.`,
          { cause: e },
        )
      }
      throw e
    }
    const mine = { childId: handle.childId } // поздний результат старого субагента не должен попасть в новую T01 после replace
    handle.result
      .then((r) => guardian.updateTask(root, task.id, r.ok
        ? { status: 'done', summary: shorten(r.text) }
        : { status: 'failed', error: r.error ? shorten(r.error, LIMITS.taskError) : undefined, summary: shorten(r.text) }, mine))
      .catch((e: Error) => guardian.updateTask(root, task.id, { status: 'failed', error: shorten(e.message, LIMITS.taskError) }, mine))
      .catch(() => undefined) // shortcut: если и запись не удалась, задачу подберёт guardian_resume.
      .finally(() => guardian.releaseTask(root, task.id, task.createdAt))
    return withChild
  } catch (e) {
    guardian.releaseTask(root, task.id, task.createdAt)
    // Best effort only: after a replace this update also fails; the original error must win.
    // The launch never succeeded, so this task did not move any requirement to in-progress.
    await guardian.updateTask(
      root, task.id, { status: 'failed', error: shorten(e instanceof Error ? e.message : String(e), LIMITS.taskError) }, { createdAt: task.createdAt },
    ).catch(() => undefined)
    throw e
  }
}

/** Слепая приёмка: ждёт отчёт и сохраняет его; статусы требований не меняет (G06). */
export async function runBlindAcceptance(guardian: RequirementGuardian, runner: TaskRunner, root: string, exec: ToolExec) {
  const state = await guardian.status(root)
  if (!state) return undefined
  const handle = await runner.audit(buildAuditPrompt(state.sourceText, root), exec)
  const r = await handle.result
  const report = shorten(r.ok ? r.text : `Acceptance review failed: ${r.error ?? 'unknown error'}\n${r.text}`.trim(), LIMITS.acceptanceReport)
  const entry = { at: new Date().toISOString(), report, childId: handle.childId }
  await guardian.setAcceptance(root, entry)
  return { ...entry, ok: r.ok }
}
