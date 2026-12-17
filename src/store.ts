import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, parse, resolve } from 'node:path'
import { GuardianError, type GuardianState } from './types.js'
import { validateState } from './validation.js'

export const STATE_RELATIVE_PATH = '.dsh/guardian-state.json'
const ARCHIVE_DIR = '.dsh/guardian-archive'
const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])

async function renameWithRetry(src: string, dest: string, attempts = 5): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    try {
      await rename(src, dest)
      return
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (!code || !RETRYABLE_RENAME_CODES.has(code) || i === attempts - 1) throw e
      await new Promise((r) => setTimeout(r, 15 * (i + 1)))
    }
  }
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
  constructor(readonly root: string) {
    this.path = join(root, STATE_RELATIVE_PATH)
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
    return validateState(parsed, this.path)
  }

  /** Временный файл + rename (с retry на Windows при EPERM/EBUSY); растит `revision`, обновляет `updatedAt` (мутирует `state`). */
  async save(state: GuardianState): Promise<void> {
    validateState(state, this.path)
    state.revision += 1
    state.updatedAt = new Date().toISOString()
    await mkdir(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.${process.pid}.tmp`
    try {
      await writeFile(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8')
      await renameWithRetry(tmp, this.path)
    } finally {
      await unlink(tmp).catch(() => undefined)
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
