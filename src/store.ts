import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, parse, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { GuardianError, type GuardianState } from './types.js'
import { withProjectLock } from './lock.js'
import { validateGuardianState } from './validation.js'

export const STATE_RELATIVE_PATH = '.dsh/guardian-state.json'
const ARCHIVE_DIR = '.dsh/guardian-archive'
const RETRYABLE_RENAME_CODES: ReadonlySet<string> = new Set(['EPERM', 'EACCES', 'EBUSY'])
const DEFAULT_RENAME_ATTEMPTS = 10
const DEFAULT_RENAME_DELAY_MS = 25

export interface StateStoreOptions {
  /** Замена нативного `fs.rename` (для детерминированных тестов). */
  rename?: (from: string, to: string) => Promise<void>
  /** Всего попыток `rename`, включая первую (по умолчанию 10). */
  renameAttempts?: number
  /** Базовая задержка между попытками в мс; растёт линейно (по умолчанию 25). */
  renameDelayMs?: number
}

export interface SaveOptions {
  /** Revision expected on disk; defaults to `state.revision` (the revision that was loaded). */
  expectedRevision?: number
  /** Set to false when the caller already holds the project lock (see `withProjectLock`). */
  lock?: boolean
}

function renameErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object' || !('code' in error)) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/** Ближайший предок с `.git`, иначе `cwd`. */
export function findProjectRoot(cwd: string): string {
  let dir = resolve(cwd)
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir
    const up = dirname(dir)
    if (up === dir || dir === parse(dir).root) return resolve(cwd)
    dir = up
  }
}

/** Файл состояния проекта: атомарная запись, битый JSON не перезаписывается. */
export class StateStore {
  readonly path: string
  private readonly renameImpl: (from: string, to: string) => Promise<void>
  private readonly renameAttempts: number
  private readonly renameDelayMs: number

  constructor(readonly root: string, options: StateStoreOptions = {}) {
    this.path = join(root, STATE_RELATIVE_PATH)
    this.renameImpl = options.rename ?? rename
    const attempts = Math.floor(options.renameAttempts ?? DEFAULT_RENAME_ATTEMPTS)
    this.renameAttempts = Number.isFinite(attempts) ? Math.max(1, attempts) : DEFAULT_RENAME_ATTEMPTS
    const delayMs = options.renameDelayMs ?? DEFAULT_RENAME_DELAY_MS
    this.renameDelayMs = Number.isFinite(delayMs) ? Math.max(0, delayMs) : DEFAULT_RENAME_DELAY_MS
  }

  async load(): Promise<GuardianState | undefined> {
    let raw: string
    try {
      raw = await readFile(this.path, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
      throw e
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (e) {
      throw new GuardianError('STATE_CORRUPT', `State file is not valid JSON: ${this.path} (${(e as Error).message}). Fix or remove it; it was not overwritten.`)
    }
    return validateGuardianState(parsed, this.path)
  }

  /**
   * Check-and-swap write under the project lock: the on-disk revision must equal
   * `expectedRevision` (default: the revision the state was loaded with), then the state is
   * written through a temp file + rename and its revision grows by one. On failure the
   * in-memory revision/updatedAt are restored so the caller can retry.
   */
  async save(state: GuardianState, options: SaveOptions = {}): Promise<void> {
    const run = async (): Promise<void> => {
      const expected = options.expectedRevision ?? state.revision
      const current = await this.load()
      const actual = current?.revision ?? 0
      if (actual !== expected) {
        throw new GuardianError('REVISION_CONFLICT', `State revision conflict in ${this.path}: expected ${expected}, found ${actual}. Reload and retry.`)
      }
      validateGuardianState(state, this.path)
      const previousRevision = state.revision
      const previousUpdatedAt = state.updatedAt
      state.revision = expected + 1
      state.updatedAt = new Date().toISOString()
      await mkdir(dirname(this.path), { recursive: true })
      const tmp = `${this.path}.${process.pid}.${randomUUID()}.tmp`
      try {
        await writeFile(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8')
        await this.renameWithRetry(tmp, this.path)
      } catch (error) {
        state.revision = previousRevision
        state.updatedAt = previousUpdatedAt
        await rm(tmp, { force: true }).catch(() => undefined)
        throw error
      }
    }
    if (options.lock === false) return run()
    return withProjectLock(this.root, run)
  }

  /** Windows иногда отдаёт EPERM/EACCES/EBUSY на rename, пока файл ещё занят; повторяем с короткой паузой. */
  private async renameWithRetry(from: string, to: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.renameImpl(from, to)
        return
      } catch (error) {
        const code = renameErrorCode(error)
        if (attempt >= this.renameAttempts || code === undefined || !RETRYABLE_RENAME_CODES.has(code)) throw error
        await delay(this.renameDelayMs * attempt)
      }
    }
  }

  /** Копия текущего файла в `.dsh/guardian-archive/<YYYY-MM-DDTHH-mm-ss>.json`; возвращает путь. */
  async archive(state: GuardianState): Promise<string> {
    const dir = join(this.root, ARCHIVE_DIR)
    await mkdir(dir, { recursive: true })
    const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-')
    let target = join(dir, `${stamp}.json`)
    for (let i = 1; existsSync(target); i++) target = join(dir, `${stamp}-${i}.json`)
    await writeFile(target, JSON.stringify(state, null, 2) + '\n', 'utf8')
    return target
  }
}
