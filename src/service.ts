import { checkGates } from './gates.js'
import { formatId, parseRequirements } from './parser.js'
import { StateStore } from './store.js'
import {
  GuardianError, type AcceptanceReport, type GuardianState, type Requirement, type RequirementStatus, type Task,
} from './types.js'

export { GuardianError }

const now = () => new Date().toISOString()
const nextNumber = (ids: string[]) => ids.reduce((max, id) => Math.max(max, Number(/\d+/.exec(id)?.[0] ?? 0)), 0) + 1

/** Сервис `ctx.requirementGuardian`. Состояние читается с диска на каждый вызов; запись на корень сериализована. */
export class RequirementGuardian {
  private readonly stores = new Map<string, StateStore>()
  private readonly queues = new Map<string, Promise<unknown>>()
  private readonly sessions = new Map<string, string>()
  /** Живые задачи этого процесса: ключ root+taskId → createdAt (защита от совпадения T01 после replace). */
  private readonly liveTasks = new Map<string, string>()
  private last?: string

  private liveKey(root: string, taskId: string): string { return `${root}\0${taskId}` }
  markTaskLive(root: string, taskId: string, createdAt: string): void { this.liveTasks.set(this.liveKey(root, taskId), createdAt) }
  releaseTask(root: string, taskId: string, createdAt: string): void {
    const key = this.liveKey(root, taskId)
    if (this.liveTasks.get(key) === createdAt) this.liveTasks.delete(key)
  }
  isTaskLive(root: string, taskId: string, createdAt: string): boolean {
    return this.liveTasks.get(this.liveKey(root, taskId)) === createdAt
  }

  private store(root: string): StateStore {
    let s = this.stores.get(root)
    if (!s) this.stores.set(root, (s = new StateStore(root)))
    this.last = root
    return s
  }

  /** Один писатель на корень: завершения задач приходят параллельно. */
  private locked<T>(root: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.queues.get(root) ?? Promise.resolve()).then(() => fn())
    this.queues.set(root, run.catch(() => undefined))
    return run
  }

  private async mutate<T>(root: string, fn: (state: GuardianState) => T | Promise<T>): Promise<T> {
    return this.locked(root, async () => {
      const store = this.store(root)
      const state = await store.load()
      if (!state) throw new GuardianError('NO_MANIFEST', 'No manifest yet. Call guardian_init first.')
      const result = await fn(state)
      await store.save(state)
      return result
    })
  }

  private makeRequirements(items: string[], from: number, at: string): Requirement[] {
    return items.map((text, i) => ({ id: formatId('R', from + i), text, status: 'open', updatedAt: at }))
  }

  init(root: string, text: string, opts: { replace?: boolean } = {}): Promise<GuardianState> {
    return this.locked(root, async () => {
      const store = this.store(root)
      const items = parseRequirements(text)
      if (items.length === 0) throw new GuardianError('EMPTY_TEXT', 'The requirements text is empty; nothing to put into the manifest.')
      const existing = await store.load()
      if (existing) {
        if (!opts.replace) throw new GuardianError('MANIFEST_EXISTS', 'A manifest already exists. Use guardian_add_requirement to append, or guardian_init with replace: true to start over (the old one is archived).')
        await store.archive(existing)
      }
      const at = now()
      const state: GuardianState = {
        version: 1, revision: existing?.revision ?? 0, sourceText: text, requirements: this.makeRequirements(items, 1, at), tasks: [], createdAt: at, updatedAt: at,
      }
      await store.save(state)
      return state
    })
  }

  addRequirements(root: string, text: string): Promise<Requirement[]> {
    return this.mutate(root, (state) => {
      const items = parseRequirements(text)
      if (items.length === 0) throw new GuardianError('EMPTY_TEXT', 'The text is empty; nothing to add.')
      const at = now()
      const added = this.makeRequirements(items, nextNumber(state.requirements.map((r) => r.id)), at)
      state.requirements.push(...added)
      state.sourceText = `${state.sourceText}\n\nAdded ${at.slice(0, 10)}: ${text.trim()}`
      return added
    })
  }

  async status(root: string): Promise<GuardianState | undefined> {
    return this.store(root).load()
  }

  /** Перечитывает файл; `running`-задачи без живого субагента в текущем процессе → `interrupted`. */
  resume(root: string): Promise<{ state: GuardianState; interrupted: Task[] } | undefined> {
    return this.locked(root, async () => {
      const store = this.store(root)
      const state = await store.load()
      if (!state) return undefined
      const at = now()
      const interrupted = state.tasks.filter((t) => t.status === 'running' && !this.isTaskLive(root, t.id, t.createdAt))
      for (const t of interrupted) { t.status = 'interrupted'; t.updatedAt = at }
      if (interrupted.length) await store.save(state)
      return { state, interrupted }
    })
  }

  setRequirementStatus(
    root: string, id: string, status: RequirementStatus, note?: string,
    opts: { expectManifestCreatedAt?: string } = {},
  ): Promise<Requirement> {
    return this.mutate(root, (state) => {
      if (opts.expectManifestCreatedAt !== undefined && state.createdAt !== opts.expectManifestCreatedAt)
        throw new GuardianError('UNKNOWN_REQUIREMENT', `Manifest was replaced before status update for ${id}.`)
      const req = state.requirements.find((r) => r.id === id)
      if (!req) throw new GuardianError('UNKNOWN_REQUIREMENT', `Unknown requirement ID: ${id}.`)
      req.status = status
      if (note === '') delete req.note
      else if (note !== undefined) req.note = note
      req.updatedAt = now()
      return { ...req }
    })
  }

  /** Новая задача `running`; её `open`-требования → `in-progress` (остальные статусы не трогаем). */
  async addTask(root: string, input: { title: string; description: string; requirementIds: string[] }): Promise<Task> {
    return (await this.addTaskWithRequirements(root, input)).task
  }

  /** То же что `addTask`, но атомарно возвращает требования и `createdAt` манифеста для запуска без гонок. */
  addTaskWithRequirements(
    root: string, input: { title: string; description: string; requirementIds: string[] },
  ): Promise<{ task: Task; requirements: Requirement[]; promotedIds: string[]; manifestCreatedAt: string }> {
    return this.mutate(root, (state) => {
      checkGates(state, { type: 'addTask', requirementIds: input.requirementIds })
      const at = now()
      const task: Task = {
        id: formatId('T', nextNumber(state.tasks.map((t) => t.id))), title: input.title, description: input.description,
        requirementIds: [...new Set(input.requirementIds)], status: 'running', createdAt: at, updatedAt: at,
      }
      const promotedIds: string[] = []
      const requirements: Requirement[] = []
      for (const r of state.requirements) {
        if (!task.requirementIds.includes(r.id)) continue
        if (r.status === 'open') { r.status = 'in-progress'; r.updatedAt = at; promotedIds.push(r.id) }
        requirements.push({ ...r })
      }
      state.tasks.push(task)
      return { task: { ...task }, requirements, promotedIds, manifestCreatedAt: state.createdAt }
    })
  }

  /** Помечает задачу `failed` при сбое до/во время запуска и откатывает `promotedIds` в `open`, если их не держат другие `running`-задачи. */
  failTaskStart(root: string, id: string, createdAt: string, error: string, promotedIds: string[]): Promise<Task> {
    return this.mutate(root, (state) => {
      const task = state.tasks.find((t) => t.id === id)
      if (!task || task.createdAt !== createdAt)
        throw new GuardianError('UNKNOWN_TASK', `Task ${id} belongs to a replaced manifest; update dropped.`)
      const at = now()
      task.status = 'failed'
      task.error = error
      task.updatedAt = at
      const stillRunning = new Set(state.tasks.filter((t) => t.id !== id && t.status === 'running').flatMap((t) => t.requirementIds))
      for (const r of state.requirements) {
        if (promotedIds.includes(r.id) && r.status === 'in-progress' && !stillRunning.has(r.id)) {
          r.status = 'open'
          r.updatedAt = at
        }
      }
      return { ...task }
    })
  }

  /**
   * Статусы требований не меняет (G06). `expect` — защита от поздних результатов: после `init` с `replace`
   * номера T01.. начинаются заново; если childId/createdAt задачи не совпали, запись отбрасывается (`UNKNOWN_TASK`).
   */
  updateTask(
    root: string, id: string, patch: Partial<Pick<Task, 'status' | 'childId' | 'summary' | 'error'>>,
    expect: Partial<Pick<Task, 'childId' | 'createdAt'>> = {},
  ): Promise<Task> {
    return this.mutate(root, (state) => {
      const task = state.tasks.find((t) => t.id === id)
      if (!task) throw new GuardianError('UNKNOWN_TASK', `Unknown task ID: ${id}.`)
      if ((expect.childId !== undefined && task.childId !== expect.childId) || (expect.createdAt !== undefined && task.createdAt !== expect.createdAt))
        throw new GuardianError('UNKNOWN_TASK', `Task ${id} belongs to a replaced manifest; update dropped.`)
      Object.assign(task, patch, { updatedAt: now() })
      return { ...task }
    })
  }

  /** Статусы требований не меняет (G06). */
  async setAcceptance(root: string, report: AcceptanceReport, opts: { expectManifestCreatedAt?: string } = {}): Promise<void> {
    await this.mutate(root, (state) => {
      if (opts.expectManifestCreatedAt !== undefined && state.createdAt !== opts.expectManifestCreatedAt)
        throw new GuardianError('NO_MANIFEST', 'Manifest was replaced during blind acceptance; report dropped.')
      state.acceptance = report
    })
  }

  lastRoot(): string | undefined { return this.last }
  rootForSession(sessionId: string): string | undefined { return this.sessions.get(sessionId) }
  rememberSession(sessionId: string, root: string): void { this.sessions.set(sessionId, root); this.last = root }
}
