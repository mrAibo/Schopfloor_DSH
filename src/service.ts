import { checkGates, evidence, formatEvidenceFailures } from './gates.js'
import { withProjectLock } from './lock.js'
import { formatId, parseRequirements } from './parser.js'
import { StateStore } from './store.js'
import {
  GuardianError, type AcceptanceReport, type AttemptRecord, type GuardianState, type NewTaskInput, type Requirement, type RequirementStatus, type Task,
} from './types.js'
import {
  LIMITS, normalizeRequirementText, validateAcceptanceReport, validateNote, validateRequirementStatus,
  validateAttempts, validateRequirementText, validateSourceText, validateTaskFields, validateTaskPatch,
} from './validation.js'

export { GuardianError }

const now = () => new Date().toISOString()
const truncate = (text: string, limit: number) => (text.length > limit ? text.slice(0, limit - 1) + '…' : text)
const nextNumber = (ids: string[]) => ids.reduce((max, id) => Math.max(max, Number(/\d+/.exec(id)?.[0] ?? 0)), 0) + 1

/** Сервис `ctx.requirementGuardian`. Состояние читается с диска на каждый вызов; запись на корень сериализована. */
export class RequirementGuardian {
  private readonly stores = new Map<string, StateStore>()
  private readonly queues = new Map<string, Promise<unknown>>()
  private readonly sessions = new Map<string, string>()
  private readonly listeners = new Set<(root: string) => void>()
  private readonly live = new Map<string, Map<string, string>>()
  private readonly audits = new Map<string, AbortController>()
  private last?: string

  private store(root: string): StateStore {
    let s = this.stores.get(root)
    if (!s) this.stores.set(root, (s = new StateStore(root)))
    this.last = root
    return s
  }

  /** Один писатель на корень: завершения задач приходят параллельно. */
  private locked<T>(root: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.queues.get(root) ?? Promise.resolve()).then(() => withProjectLock(root, fn))
    this.queues.set(root, run.catch(() => undefined))
    return run
  }

  private async mutate<T>(root: string, fn: (state: GuardianState) => T | Promise<T>): Promise<T> {
    return this.locked(root, async () => {
      const store = this.store(root)
      const state = await store.load()
      if (!state) throw new GuardianError('NO_MANIFEST', 'No manifest yet. Call guardian_init first.')
      const result = await fn(state)
      await store.save(state, { lock: false })
      this.notify(root)
      return result
    })
  }

  private makeRequirements(items: string[], from: number, at: string): Requirement[] {
    return items.map((text, i) => ({ id: formatId('R', from + i), text, status: 'open', updatedAt: at }))
  }

  private checkRequirementTexts(texts: string[], existing: Array<{ id?: string; text: string }> = []): void {
    const seen = new Map<string, string>()
    for (const item of existing) seen.set(normalizeRequirementText(item.text), item.id ?? 'existing')
    for (const text of texts) {
      validateRequirementText(text)
      const key = normalizeRequirementText(text)
      const prior = seen.get(key)
      if (prior) {
        const short = text.length > 80 ? text.slice(0, 79) + '…' : text
        throw new GuardianError('DUPLICATE_REQUIREMENT', `Duplicate requirement text${prior === 'existing' ? '' : ` (same as ${prior})`}: "${short}".`)
      }
      seen.set(key, 'new')
    }
  }

  init(root: string, text: string, opts: { replace?: boolean } = {}): Promise<GuardianState> {
    return this.locked(root, async () => {
      const store = this.store(root)
      const sourceText = validateSourceText(text)
      const items = parseRequirements(sourceText)
      if (items.length === 0) throw new GuardianError('EMPTY_TEXT', 'The requirements text is empty; nothing to put into the manifest.')
      this.checkRequirementTexts(items)
      const existing = await store.load()
      if (existing) {
        if (!opts.replace) throw new GuardianError('MANIFEST_EXISTS', 'A manifest already exists. Use guardian_add_requirement to append, or guardian_init with replace: true to start over (the old one is archived).')
        await store.archive(existing)
      }
      const at = now()
      const state: GuardianState = {
        version: 1, revision: existing?.revision ?? 0, sourceText, requirements: this.makeRequirements(items, 1, at), tasks: [], createdAt: at, updatedAt: at,
      }
      await store.save(state, { lock: false })
      this.notify(root)
      return state
    })
  }

  addRequirements(root: string, text: string): Promise<Requirement[]> {
    return this.mutate(root, (state) => {
      const sourceText = validateSourceText(text)
      const items = parseRequirements(sourceText)
      if (items.length === 0) throw new GuardianError('EMPTY_TEXT', 'The text is empty; nothing to add.')
      this.checkRequirementTexts(items, state.requirements)
      const at = now()
      const added = this.makeRequirements(items, nextNumber(state.requirements.map((r) => r.id)), at)
      const addition = `\n\nAdded ${at.slice(0, 10)}: ${sourceText.trim()}`
      if (state.sourceText.length + addition.length > LIMITS.sourceText) {
        throw new GuardianError('TEXT_TOO_LONG', `Requirements text is too long: adding this would exceed ${LIMITS.sourceText} characters.`)
      }
      state.requirements.push(...added)
      state.sourceText += addition
      return added
    })
  }

  async status(root: string): Promise<GuardianState | undefined> {
    return this.store(root).load()
  }

  /**
   * Перечитывает файл; `running`-задачи без живого субагента в этом процессе → `interrupted`.
   * Задачи, запущенные этим экземпляром сервиса и ещё не завершившиеся, остаются `running`.
   */
  resume(root: string): Promise<{ state: GuardianState; interrupted: Task[]; live: Task[] } | undefined> {
    return this.locked(root, async () => {
      const store = this.store(root)
      const state = await store.load()
      if (!state) return undefined
      const at = now()
      const interrupted: Task[] = []
      const live: Task[] = []
      for (const t of state.tasks) {
        if (t.status !== 'running') continue
        if (this.isTaskLive(root, t)) live.push({ ...t })
        else {
          t.status = 'interrupted'
          t.updatedAt = at
          interrupted.push({ ...t })
        }
      }
      if (interrupted.length) {
        await store.save(state, { lock: false })
        this.notify(root)
      }
      return { state, interrupted, live }
    })
  }

  setRequirementStatus(
    root: string, id: string, status: RequirementStatus, note?: string,
    opts: { expectManifestCreatedAt?: string } = {},
  ): Promise<Requirement> {
    return this.mutate(root, (state) => {
      if (opts.expectManifestCreatedAt !== undefined && state.createdAt !== opts.expectManifestCreatedAt)
        throw new GuardianError('UNKNOWN_REQUIREMENT', `Manifest was replaced before status update for ${id}.`)
      const nextStatus = validateRequirementStatus(status)
      const nextNote = validateNote(note)
      const req = state.requirements.find((r) => r.id === id)
      if (!req) throw new GuardianError('UNKNOWN_REQUIREMENT', `Unknown requirement ID: ${id}.`)
      req.status = nextStatus
      if (nextNote === '') delete req.note
      else if (nextNote !== undefined) req.note = nextNote
      req.updatedAt = now()
      return { ...req }
    })
  }

  /**
   * Apply several requirement status decisions atomically in one locked write.
   * Every id/status/note is validated before any requirement is changed, so a
   * bad entry leaves the whole manifest untouched.
   */
  setRequirementStatuses(
    root: string,
    updates: Array<{ id: string; status: RequirementStatus; note?: string }>,
    opts: { expectManifestCreatedAt?: string } = {},
  ): Promise<Requirement[]> {
    return this.mutate(root, (state) => {
      if (opts.expectManifestCreatedAt !== undefined && state.createdAt !== opts.expectManifestCreatedAt)
        throw new GuardianError('UNKNOWN_REQUIREMENT', 'Manifest was replaced before status update.')
      if (!Array.isArray(updates) || updates.length === 0)
        throw new GuardianError('INVALID_ARGUMENT', 'Requirement updates must be a non-empty array.')
      const seen = new Set<string>()
      const targets: Array<{ req: Requirement; status: RequirementStatus; note: string | undefined }> = []
      for (const update of updates) {
        if (!update || typeof update !== 'object' || Array.isArray(update))
          throw new GuardianError('INVALID_ARGUMENT', 'Each requirement update must be an object.')
        if (typeof update.id !== 'string' || update.id.trim() === '')
          throw new GuardianError('INVALID_ARGUMENT', 'Each requirement update needs a non-empty "id".')
        if (seen.has(update.id))
          throw new GuardianError('INVALID_ARGUMENT', `Duplicate requirement ID in updates: ${update.id}.`)
        seen.add(update.id)
        const nextStatus = validateRequirementStatus(update.status)
        const nextNote = validateNote(update.note)
        const req = state.requirements.find((r) => r.id === update.id)
        if (!req) throw new GuardianError('UNKNOWN_REQUIREMENT', `Unknown requirement ID: ${update.id}.`)
        targets.push({ req, status: nextStatus, note: nextNote })
      }
      const at = now()
      for (const target of targets) {
        target.req.status = target.status
        if (target.note === '') delete target.req.note
        else if (target.note !== undefined) target.req.note = target.note
        target.req.updatedAt = at
      }
      return targets.map(({ req }) => ({ ...req }))
    })
  }

  /**
   * Новая задача `running`; её `open`-требования → `in-progress` (остальные статусы не трогаем).
   */
  async addTask(root: string, input: NewTaskInput): Promise<Task> {
    return (await this.addTaskWithRequirements(root, input)).task
  }

  /** Как `addTask`, но атомарно возвращает требования, `promotedIds` и `createdAt` манифеста для запуска без гонок. */
  addTaskWithRequirements(
    root: string, input: NewTaskInput,
  ): Promise<{ task: Task; requirements: Requirement[]; promotedIds: string[]; manifestCreatedAt: string }> {
    return this.mutate(root, (state) => {
      const clean = validateTaskFields(input)
      checkGates(state, { type: 'addTask', requirementIds: clean.requirementIds })
      const at = now()
      const task: Task = {
        id: formatId('T', nextNumber(state.tasks.map((t) => t.id))), title: clean.title, description: clean.description,
        requirementIds: [...clean.requirementIds], status: 'running', createdAt: at, updatedAt: at,
        ...(clean.artifacts !== undefined ? { artifacts: clean.artifacts } : {}),
        ...(clean.acceptance !== undefined ? { acceptance: clean.acceptance } : {}),
      }
      const promotedIds: string[] = []
      const requirements: Requirement[] = []
      for (const r of state.requirements) {
        if (!task.requirementIds.includes(r.id)) continue
        if (r.status === 'open') {
          r.status = 'in-progress'
          r.updatedAt = at
          promotedIds.push(r.id)
        }
        requirements.push({ ...r })
      }
      state.tasks.push(task)
      return { task: { ...task }, requirements, promotedIds, manifestCreatedAt: state.createdAt }
    })
  }

  /** Помечает задачу `failed` при сбое запуска и откатывает `promotedIds` в `open`, если их не держат другие `running`-задачи. */
  failTaskStart(
    root: string, id: string, createdAt: string, error: string, promotedIds: string[],
    system: { attempts?: AttemptRecord[] } = {},
  ): Promise<Task> {
    return this.mutate(root, (state) => {
      const task = state.tasks.find((t) => t.id === id)
      if (!task || task.createdAt !== createdAt)
        throw new GuardianError('UNKNOWN_TASK', `Task ${id} belongs to a replaced manifest; update dropped.`)
      const clean = validateTaskPatch({ status: 'failed', error })
      const attempts = system.attempts !== undefined ? validateAttempts(system.attempts, 'task') : undefined
      Object.assign(task, clean, { updatedAt: now() })
      if (attempts !== undefined) task.attempts = attempts
      const at = now()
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
   * Любой перевод задачи в `done` прогоняет детерминированный evidence-гейт: при провале задача
   * становится `failed` с перечислением нарушений в `error`, при успехе результат сохраняется в `evidence`.
   */
  updateTask(
    root: string, id: string, patch: Partial<Pick<Task, 'status' | 'childId' | 'summary' | 'error'>>,
    expect: Partial<Pick<Task, 'childId' | 'createdAt'>> = {},
    system: { attempts?: AttemptRecord[] } = {},
  ): Promise<Task> {
    return this.mutate(root, async (state) => {
      const clean = validateTaskPatch(patch)
      const attempts = system.attempts !== undefined ? validateAttempts(system.attempts, 'task') : undefined
      const task = state.tasks.find((t) => t.id === id)
      if (!task) throw new GuardianError('UNKNOWN_TASK', `Unknown task ID: ${id}.`)
      if ((expect.childId !== undefined && task.childId !== expect.childId) || (expect.createdAt !== undefined && task.createdAt !== expect.createdAt))
        throw new GuardianError('UNKNOWN_TASK', `Task ${id} belongs to a replaced manifest; update dropped.`)
      const at = now()
      const scoped = task.artifacts !== undefined || task.acceptance !== undefined
      if (clean.status === 'done' && scoped) {
        const result = await evidence(root, { ...state, tasks: [task] })
        task.evidence = { checkedAt: at, ok: result.ok, failures: result.failures }
        Object.assign(task, clean, { updatedAt: at })
        if (attempts !== undefined) task.attempts = attempts
        if (!result.ok) {
          task.status = 'failed'
          task.error = truncate(formatEvidenceFailures(result.failures), LIMITS.taskError)
        }
        return { ...task }
      }
      Object.assign(task, clean, { updatedAt: at })
      if (attempts !== undefined) task.attempts = attempts
      return { ...task }
    })
  }

  /** Статусы требований не меняет (G06). */
  async setAcceptance(root: string, report: AcceptanceReport, opts: { expectManifestCreatedAt?: string } = {}): Promise<void> {
    await this.mutate(root, (state) => {
      if (opts.expectManifestCreatedAt !== undefined && state.createdAt !== opts.expectManifestCreatedAt)
        throw new GuardianError('NO_MANIFEST', 'Manifest was replaced during blind acceptance; report dropped.')
      state.acceptance = validateAcceptanceReport(report)
    })
  }

  isAcceptanceRunning(root: string): boolean { return this.audits.has(root) }

  /** Stops the running blind acceptance; false when none is running. */
  stopAcceptance(root: string): boolean {
    const audit = this.audits.get(root)
    audit?.abort()
    return audit !== undefined
  }

  /** One blind acceptance per project at a time; `stop` aborts when the user stops it. */
  async withAcceptance<T>(root: string, run: (stop: AbortSignal) => Promise<T>): Promise<T> {
    if (this.audits.has(root)) throw new GuardianError('ACCEPTANCE_RUNNING', 'Blind acceptance is already running for this project.')
    const audit = new AbortController()
    this.audits.set(root, audit)
    this.notify(root)
    try {
      return await run(audit.signal)
    } finally {
      this.audits.delete(root)
      this.notify(root)
    }
  }

  /** Marks a task as having a live subagent in this process; cleared when its result is applied. */
  markTaskLive(root: string, taskId: string, createdAt: string): void {
    let tasks = this.live.get(root)
    if (!tasks) this.live.set(root, (tasks = new Map()))
    tasks.set(taskId, createdAt)
  }

  releaseTask(root: string, taskId: string, createdAt: string): void {
    const tasks = this.live.get(root)
    if (tasks?.get(taskId) !== createdAt) return
    tasks.delete(taskId)
    if (tasks.size === 0) this.live.delete(root)
  }

  private isTaskLive(root: string, task: Task): boolean {
    return this.live.get(root)?.get(task.id) === task.createdAt
  }

  /** Subscribes to successful state changes (used by the SSE tab endpoint). */
  subscribe(listener: (root: string) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private notify(root: string): void {
    for (const listener of this.listeners) {
      try { listener(root) } catch { /* a broken subscriber must not fail a state change */ }
    }
  }

  lastRoot(): string | undefined { return this.last }
  rootForSession(sessionId: string): string | undefined { return this.sessions.get(sessionId) }
  rememberSession(sessionId: string, root: string): void {
    const previous = this.sessions.get(sessionId)
    this.sessions.set(sessionId, root)
    this.last = root
    if (previous !== root) this.notify(root)
  }
}
