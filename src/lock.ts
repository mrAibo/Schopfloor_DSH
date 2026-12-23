import { randomUUID } from 'node:crypto'
import { link, mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { GuardianError } from './types.js'

/** Minimal filesystem surface used by the lock; injectable for deterministic failure tests. */
export interface LockFileHandle {
  writeFile(data: string, encoding: BufferEncoding): Promise<void>
  close(): Promise<void>
}

export interface LockFileSystem {
  mkdir(path: string, options: { recursive: true }): Promise<unknown>
  open(path: string, flags: string): Promise<LockFileHandle>
  readFile(path: string, encoding: BufferEncoding): Promise<string>
  rename(from: string, to: string): Promise<void>
  link(existing: string, newPath: string): Promise<void>
  rm(path: string, options?: { force?: boolean }): Promise<void>
}

/**
 * Windows briefly answers EPERM/EBUSY while an antivirus or another writer touches the file
 * (also for a lock that is being deleted). Retry for about a second before failing closed.
 */
async function retryBusy<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run()
    } catch (error) {
      if (process.platform !== 'win32' || attempt >= 10 || !isWindowsConflict(error)) throw error
      await delay(20 * attempt)
    }
  }
}

export const defaultLockFileSystem: LockFileSystem = {
  mkdir: async (path, options) => { await mkdir(path, options) },
  open: async (path, flags) => {
    const handle = await retryBusy(() => open(path, flags))
    return {
      writeFile: (data, encoding) => handle.writeFile(data, encoding),
      close: () => handle.close(),
    }
  },
  readFile: (path, encoding) => retryBusy(() => readFile(path, encoding)),
  rename: (from, to) => retryBusy(() => rename(from, to)),
  link: (existing, newPath) => retryBusy(() => link(existing, newPath)),
  rm: (path, options) => retryBusy(() => rm(path, options)),
}

export interface LockOptions {
  /** How long to wait for another writer, in milliseconds (default 10s). */
  timeoutMs?: number
  /** Deprecated and ignored: a lock is never considered stale by age. Kept for source compatibility. */
  staleMs?: number
  /** Delay between acquisition attempts, in milliseconds (default 20ms). */
  retryMs?: number
  /**
   * Explicit opt-in to take over a foreign, well-formed lock (default false). Without it only a
   * lock whose owner process on this machine is gone is taken over, never one that is merely old.
   */
  takeover?: boolean
  /** Lifetime of the takeover ticket in milliseconds (default 15s). */
  takeoverTicketTtlMs?: number
  /** Filesystem implementation override (tests only). */
  fs?: LockFileSystem
}

export interface ReleaseOptions {
  /** Filesystem implementation override (tests only). */
  fs?: LockFileSystem
}

export interface LockRecord {
  version?: number
  pid?: number
  /** Machine and platform of `pid`; a PID proves nothing elsewhere (WSL shares the Windows host name). */
  host?: string
  token: string
  fence: number
  at?: string
}

export interface LockHandle {
  token: string
  fence: number
}

interface TakeoverTicket {
  token: string
  fence: number
  expiresAtMs: number
}

const DEFAULT_TIMEOUT_MS = 10_000
const DEFAULT_RETRY_MS = 20
const DEFAULT_TAKEOVER_TTL_MS = 15_000
const TICKET_SUFFIX = '.reclaim'
const FENCE_SUFFIX = '.fence'
const WINDOWS_CONFLICT_CODES: ReadonlySet<string> = new Set(['EPERM', 'EBUSY', 'EACCES', 'ETXTBSY'])

const HOST = `${process.platform}:${hostname()}`

/** True only when the lock was written on this machine and its process no longer exists. */
function ownerIsGone(record: LockRecord): boolean {
  if (record.host !== HOST || record.pid === undefined || record.pid <= 0) return false
  try {
    process.kill(record.pid, 0)
    return false
  } catch (error) {
    return errorCode(error) === 'ESRCH'
  }
}

const errorCode = (error: unknown): string | undefined => {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

const isWindowsConflict = (error: unknown): boolean => {
  const code = errorCode(error)
  return code !== undefined && WINDOWS_CONFLICT_CODES.has(code)
}

const ioConflict = (action: string, path: string, error: unknown): GuardianError => {
  const code = errorCode(error) ?? 'unknown'
  return new GuardianError(
    'STATE_LOCK_IO',
    `State lock ${action} failed for ${path} with ${code}; refusing to continue (fail-closed). ` +
    'Close processes holding the file (editors, antivirus) and retry; no partial lock file was kept.',
  )
}

function assertSafePathShape(value: string, label: string): void {
  if (value.includes('\u0000')) {
    throw new GuardianError('STATE_LOCK_INVALID_PATH', `${label} contains a NUL character; refusing lock file operations.`)
  }
  if (value.split(/[\\/]+/).some((segment) => segment === '..')) {
    throw new GuardianError('STATE_LOCK_INVALID_PATH', `${label} contains a ".." segment; refusing lock file operations.`)
  }
  if (value.trim() === '') {
    throw new GuardianError('STATE_LOCK_INVALID_PATH', `${label} is empty; refusing lock file operations.`)
  }
}

/** Path of the per-project inter-process state lock. Rejects unsafe path shapes before any I/O. */
export function lockPathFor(root: string): string {
  assertSafePathShape(root, 'Project root')
  const path = join(root, '.dsh', 'guardian-state.lock')
  assertSafePathShape(path, 'Lock path')
  return path
}

const ticketPathFor = (path: string): string => path + TICKET_SUFFIX
const fencePathFor = (path: string): string => path + FENCE_SUFFIX

async function readText(fs: LockFileSystem, path: string): Promise<string | undefined> {
  try {
    return await fs.readFile(path, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined
    if (isWindowsConflict(error)) throw ioConflict('read', path, error)
    throw error
  }
}

function parseLockRecord(raw: string): LockRecord | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  const record = parsed as Record<string, unknown>
  if (typeof record.token !== 'string' || record.token.length === 0) return undefined
  if (typeof record.fence !== 'number' || !Number.isInteger(record.fence) || record.fence < 1) return undefined
  return {
    version: typeof record.version === 'number' ? record.version : undefined,
    pid: typeof record.pid === 'number' && Number.isInteger(record.pid) ? record.pid : undefined,
    host: typeof record.host === 'string' ? record.host : undefined,
    token: record.token,
    fence: record.fence,
    at: typeof record.at === 'string' ? record.at : undefined,
  }
}

function unreadableLockError(path: string): GuardianError {
  return new GuardianError(
    'STATE_LOCK_UNREADABLE',
    `State lock ${path} is not valid JSON or lacks the required token/fence fields (legacy or damaged lock). ` +
    'It was NOT removed or taken over. Manual recovery: verify no Schopfloor writer is active (the owner pid, if present, is in the file), ' +
    'then delete the lock file yourself and retry.',
  )
}

async function readLock(path: string, fs: LockFileSystem): Promise<LockRecord | undefined> {
  const raw = await readText(fs, path)
  if (raw === undefined) return undefined
  const record = parseLockRecord(raw)
  if (!record) throw unreadableLockError(path)
  return record
}

async function readFenceCounter(path: string, fs: LockFileSystem): Promise<number> {
  const counterPath = fencePathFor(path)
  const raw = await readText(fs, counterPath)
  if (raw === undefined) return 0
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    parsed = undefined
  }
  const value = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>).fence
    : undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new GuardianError(
      'STATE_LOCK_UNREADABLE',
      `State lock fence counter ${counterPath} is unreadable. It was NOT removed. ` +
      'Manual recovery: verify no Schopfloor writer is active, then delete the fence counter file and retry.',
    )
  }
  return value
}

async function writeTempJson(path: string, payload: string, fs: LockFileSystem, action: string): Promise<string> {
  const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`
  let handle: LockFileHandle | undefined
  try {
    handle = await fs.open(tmp, 'wx')
    await handle.writeFile(payload, 'utf8')
    await handle.close()
    handle = undefined
    return tmp
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined)
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    if (isWindowsConflict(error)) throw ioConflict(action, tmp, error)
    throw error
  }
}

async function writeFenceCounter(path: string, fence: number, fs: LockFileSystem): Promise<void> {
  const counterPath = fencePathFor(path)
  const tmp = await writeTempJson(counterPath, `${JSON.stringify({ fence })}\n`, fs, 'write fence counter')
  try {
    await fs.rename(tmp, counterPath)
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    if (isWindowsConflict(error)) throw ioConflict('rename fence counter', counterPath, error)
    throw error
  }
}

async function createTicket(ticketPath: string, ticket: unknown, fs: LockFileSystem): Promise<void> {
  let handle: LockFileHandle
  try {
    // O_EXCL: exactly one contender creates the takeover ticket.
    handle = await fs.open(ticketPath, 'wx')
  } catch (error) {
    if (isWindowsConflict(error)) throw ioConflict('create takeover ticket', ticketPath, error)
    throw error
  }
  try {
    await handle.writeFile(`${JSON.stringify(ticket)}\n`, 'utf8')
    await handle.close()
  } catch (error) {
    await handle.close().catch(() => undefined)
    await fs.rm(ticketPath, { force: true }).catch(() => undefined)
    if (isWindowsConflict(error)) throw ioConflict('write takeover ticket', ticketPath, error)
    throw error
  }
}

function parseTicket(raw: string): TakeoverTicket | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  const record = parsed as Record<string, unknown>
  if (typeof record.token !== 'string' || record.token.length === 0) return undefined
  if (typeof record.fence !== 'number' || !Number.isInteger(record.fence) || record.fence < 1) return undefined
  if (typeof record.expiresAt !== 'string') return undefined
  const expiresAtMs = Date.parse(record.expiresAt)
  if (!Number.isFinite(expiresAtMs)) return undefined
  return { token: record.token, fence: record.fence, expiresAtMs }
}

function existingTicketError(ticketPath: string, raw: string): GuardianError {
  const ticket = parseTicket(raw)
  if (!ticket) {
    return new GuardianError(
      'STATE_LOCK_TAKEOVER_TICKET',
      `Takeover ticket ${ticketPath} is unreadable (invalid JSON or missing token/fence/expiresAt). ` +
      'It blocks takeover and was NOT removed. Manual recovery: verify no takeover is active, then remove the ticket file yourself and retry.',
    )
  }
  if (ticket.expiresAtMs <= Date.now()) {
    return new GuardianError(
      'STATE_LOCK_TAKEOVER_EXPIRED',
      `Takeover ticket ${ticketPath} expired at ${new Date(ticket.expiresAtMs).toISOString()} (fence ${ticket.fence}). ` +
      'An expired ticket grants no ownership and was not used; the existing lock was not modified. ' +
      'Manual recovery: verify no takeover is active, remove the expired ticket yourself and retry.',
    )
  }
  return new GuardianError(
    'STATE_LOCK_TAKEOVER_BUSY',
    `Another takeover contender holds valid ticket ${ticketPath} (fence ${ticket.fence}, expires ${new Date(ticket.expiresAtMs).toISOString()}). ` +
    'The existing lock was not modified; retry after the ticket is gone.',
  )
}

async function removeOwnTicket(ticketPath: string, token: string, fs: LockFileSystem): Promise<void> {
  const raw = await readText(fs, ticketPath)
  if (raw === undefined) return
  const ticket = parseTicket(raw)
  if (!ticket || ticket.token !== token) return
  try {
    await fs.rm(ticketPath, { force: true })
  } catch (error) {
    if (isWindowsConflict(error)) throw ioConflict('remove takeover ticket', ticketPath, error)
    throw error
  }
}

async function ensureDirectory(path: string, fs: LockFileSystem): Promise<void> {
  try {
    await fs.mkdir(path, { recursive: true })
  } catch (error) {
    if (isWindowsConflict(error)) throw ioConflict('create directory', path, error)
    throw error
  }
}

async function tryCreateFresh(path: string, fs: LockFileSystem): Promise<LockHandle | undefined> {
  // An active takeover ticket owns the replacement decision; never publish a fresh lock under it.
  const ticketRaw = await readText(fs, ticketPathFor(path))
  if (ticketRaw !== undefined) return undefined

  const fence = (await readFenceCounter(path, fs)) + 1
  const token = randomUUID()
  const record: LockRecord = {
    version: 1,
    pid: process.pid,
    host: HOST,
    token,
    fence,
    at: new Date().toISOString(),
  }
  const tmp = await writeTempJson(path, `${JSON.stringify(record)}\n`, fs, 'write state lock')
  try {
    try {
      // Hard link publishes the complete temp file atomically and fails with EEXIST if the lock exists.
      await fs.link(tmp, path)
    } catch (error) {
      const code = errorCode(error)
      if (code === 'EEXIST') return undefined
      if (isWindowsConflict(error)) throw ioConflict('publish state lock', path, error)
      throw error
    }
    // Only the contender that actually published the lock may advance the shared
    // fence counter. Writing it before link made concurrent fresh contenders race
    // on the counter file (on Windows the loser could fail with EPERM/EBUSY).
    // A contender may also have prepared its record before the previous holder
    // advanced the counter and linked it afterwards. In that case the candidate
    // fence is stale: drop only our own lock and retry instead of publishing a
    // duplicate fence.
    try {
      const counter = await readFenceCounter(path, fs)
      if (counter >= fence) {
        const current = await readLock(path, fs)
        if (current?.token === token) await fs.rm(path, { force: true })
        return undefined
      }
      await writeFenceCounter(path, fence, fs)
    } catch (error) {
      // We own the lock, but cannot durably record the fence. Remove only our
      // lock and fail closed instead of leaving an unrecorded acquisition.
      try {
        const current = await readLock(path, fs)
        if (current?.token === token) await fs.rm(path, { force: true })
      } catch {
        // Preserve the original I/O error; manual recovery follows its message.
      }
      throw error
    }
    return { token, fence }
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
  }
}

async function takeover(
  path: string, observed: LockRecord, options: LockOptions, fs: LockFileSystem,
): Promise<LockHandle> {
  const ticketPath = ticketPathFor(path)
  const ttl = Math.max(1, options.takeoverTicketTtlMs ?? DEFAULT_TAKEOVER_TTL_MS)
  const token = randomUUID()
  const fence = observed.fence + 1
  const now = Date.now()
  const ticket = {
    version: 1,
    pid: process.pid,
    token,
    fence,
    at: new Date(now).toISOString(),
    expiresAt: new Date(now + ttl).toISOString(),
  }
  try {
    await createTicket(ticketPath, ticket, fs)
  } catch (error) {
    if (errorCode(error) === 'EEXIST') {
      const raw = await readText(fs, ticketPath)
      if (raw === undefined) {
        throw new GuardianError('STATE_LOCK_TAKEOVER_BUSY', `Takeover ticket ${ticketPath} disappeared during the race; retry the takeover.`)
      }
      throw existingTicketError(ticketPath, raw)
    }
    throw error
  }

  let tmp: string | undefined
  try {
    // CAS check before the atomic rename: the lock must still be the exact observed record.
    const current = await readLock(path, fs)
    if (!current) {
      throw new GuardianError('STATE_LOCK_TAKEOVER_RACE', `Lock ${path} disappeared during takeover; no ownership was assumed. Retry.`)
    }
    if (current.token !== observed.token || current.fence !== observed.fence) {
      throw new GuardianError(
        'STATE_LOCK_TAKEOVER_RACE',
        `Lock ${path} changed during takeover (expected fence ${observed.fence}, found fence ${current.fence}); takeover aborted.`,
      )
    }

    const counter = await readFenceCounter(path, fs)
    if (counter < fence) await writeFenceCounter(path, fence, fs)

    tmp = await writeTempJson(
      path,
      `${JSON.stringify({ version: 1, pid: process.pid, host: HOST, token, fence, at: new Date().toISOString() })}\n`,
      fs,
      'write takeover lock',
    )

    // Re-check immediately before rename to keep the CAS window as small as possible.
    const beforeRename = await readLock(path, fs)
    if (!beforeRename || beforeRename.token !== observed.token || beforeRename.fence !== observed.fence) {
      throw new GuardianError(
        'STATE_LOCK_TAKEOVER_RACE',
        `Lock ${path} changed before the takeover rename (expected fence ${observed.fence}); takeover aborted.`,
      )
    }

    try {
      await fs.rename(tmp, path)
    } catch (error) {
      if (isWindowsConflict(error)) throw ioConflict('rename takeover lock', path, error)
      throw error
    }
    tmp = undefined

    // CAS check after the atomic rename: the lock must hold exactly our token and fence.
    const after = await readLock(path, fs)
    if (!after || after.token !== token || after.fence !== fence) {
      throw new GuardianError(
        'STATE_LOCK_TAKEOVER_RACE',
        `Lock ${path} did not contain the new token/fence ${fence} after the takeover rename; failing closed.`,
      )
    }
    return { token, fence }
  } finally {
    if (tmp) await fs.rm(tmp, { force: true }).catch(() => undefined)
    await removeOwnTicket(ticketPath, token, fs).catch(() => undefined)
  }
}

async function acquire(path: string, options: LockOptions): Promise<LockHandle> {
  const fs = options.fs ?? defaultLockFileSystem
  const timeoutMs = Math.max(0, options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  const retryMs = Math.max(1, options.retryMs ?? DEFAULT_RETRY_MS)
  const deadline = Date.now() + timeoutMs
  await ensureDirectory(dirname(path), fs)

  for (;;) {
    const raw = await readText(fs, path)
    if (raw === undefined) {
      const handle = await tryCreateFresh(path, fs)
      if (handle) return handle
    } else {
      const record = parseLockRecord(raw)
      if (!record) throw unreadableLockError(path)
      if (options.takeover) return await takeover(path, record, options, fs)
      if (ownerIsGone(record)) {
        try {
          return await takeover(path, record, options, fs)
        } catch (error) {
          // Another writer is recovering the same orphan: wait for it like for any other lock.
          const code = errorCode(error)
          if (code !== 'STATE_LOCK_TAKEOVER_BUSY' && code !== 'STATE_LOCK_TAKEOVER_RACE') throw error
          // Windows cannot replace a file while others keep opening it, so leave the winner room to finish.
          await delay(100)
        }
      }
    }
    if (Date.now() >= deadline) {
      throw new GuardianError(
        'STATE_LOCKED',
        `Timed out waiting for the state lock: ${path}. It is recovered automatically only when its owner process on this machine is gone, never by file age. ` +
        'If no other process is writing and the lock or ' +
        `takeover ticket (${ticketPathFor(path)}) is orphaned, verify its owner and recover it manually.`,
      )
    }
    await delay(retryMs)
  }
}

/**
 * Removes the lock only when its owner token matches. A mismatch (including an unreadable or
 * legacy lock) is refused with `STATE_LOCK_TOKEN_MISMATCH` and the file is left untouched.
 */
export async function releaseProjectLock(root: string, token: string, options: ReleaseOptions = {}): Promise<void> {
  const path = lockPathFor(root)
  const fs = options.fs ?? defaultLockFileSystem
  const raw = await readText(fs, path)
  if (raw === undefined) return
  const record = parseLockRecord(raw)
  if (!record) {
    throw new GuardianError(
      'STATE_LOCK_TOKEN_MISMATCH',
      `Refusing to remove lock ${path}: its contents are unreadable or legacy, so the owner token cannot be verified. ` +
      'Manual recovery: verify no Schopfloor writer is active, delete the lock file yourself and retry.',
    )
  }
  if (record.token !== token) {
    throw new GuardianError(
      'STATE_LOCK_TOKEN_MISMATCH',
      `Refusing to remove lock ${path}: its owner token does not match this holder. The foreign lock was not removed.`,
    )
  }
  try {
    await fs.rm(path, { force: true })
  } catch (error) {
    if (isWindowsConflict(error)) throw ioConflict('release', path, error)
    throw error
  }
}

/**
 * Runs `fn` while holding an exclusive per-project file lock. The lock record is published
 * atomically (complete temp file hard-linked into place) and carries an owner PID, a unique
 * `token` and a monotonic `fence` >= 1. The lock is never treated as stale by age;
 * it is taken over only when its owner process on this machine is gone or with `takeover: true`.
 */
export async function withProjectLock<T>(root: string, fn: () => Promise<T> | T, options: LockOptions = {}): Promise<T> {
  const path = lockPathFor(root)
  const handle = await acquire(path, options)
  try {
    return await fn()
  } finally {
    try {
      await releaseProjectLock(root, handle.token, { fs: options.fs })
    } catch (error) {
      // A foreign lock replaced ours: refuse to delete it, as releaseProjectLock demands.
      if (!(error instanceof GuardianError && error.code === 'STATE_LOCK_TOKEN_MISMATCH')) throw error
    }
  }
}
