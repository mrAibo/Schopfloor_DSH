import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join, parse, resolve } from 'node:path'
import { GuardianError, type GuardianState } from './types.js'

export const STATE_RELATIVE_PATH = '.dsh/guardian-state.json'
const ARCHIVE_DIR = '.dsh/guardian-archive'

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
    const s = parsed as Partial<GuardianState> | null
    if (!s || typeof s !== 'object' || !Array.isArray(s.requirements) || !Array.isArray(s.tasks)) {
      throw new GuardianError('STATE_CORRUPT', `State file has an unexpected shape: ${this.path}. It was not overwritten.`)
    }
    return s as GuardianState
  }

  /** Временный файл + rename; растит `revision`, обновляет `updatedAt` (мутирует `state`). */
  async save(state: GuardianState): Promise<void> {
    state.revision += 1
    state.updatedAt = new Date().toISOString()
    await mkdir(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.${process.pid}.tmp`
    await writeFile(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8')
    await rename(tmp, this.path)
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
