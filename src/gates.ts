import { constants } from 'node:fs'
import { access, lstat, open, readlink, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  GuardianError, type EvidenceFailure, type EvidenceResult, type GuardianErrorCode, type GuardianState,
} from './types.js'
import { artifactPathProblem } from './validation.js'

export type GateAction = { type: 'addTask'; requirementIds: string[] }
export interface GateFailure { code: GuardianErrorCode; message: string }
/** Точка расширения для гейтов G1–G4; сейчас проверяет ссылки, дубли и закрытые требования. */
export type Gate = (state: GuardianState, action: GateAction) => GateFailure | undefined

export const gates: Gate[] = [
  (state, action) => {
    if (action.requirementIds.length === 0) {
      return { code: 'NO_REQUIREMENT_IDS', message: 'A task must reference at least one requirement ID.' }
    }
    const seen = new Set<string>()
    const duplicates = action.requirementIds.filter((id) => (seen.has(id) ? true : (seen.add(id), false)))
    if (duplicates.length) {
      return { code: 'DUPLICATE_REQUIREMENT_ID', message: `Duplicate requirement ID(s) in the task: ${duplicates.join(', ')}.` }
    }
    const known = new Set(state.requirements.map((r) => r.id))
    const unknown = action.requirementIds.filter((id) => !known.has(id))
    if (unknown.length) return { code: 'UNKNOWN_REQUIREMENT', message: `Unknown requirement ID(s): ${unknown.join(', ')}.` }
    const closed = state.requirements.filter((r) => action.requirementIds.includes(r.id) && (r.status === 'done' || r.status === 'cancelled'))
    return closed.length
      ? { code: 'REQUIREMENT_NOT_OPEN', message: `Requirement(s) ${closed.map((r) => r.id).join(', ')} are already ${closed.map((r) => r.status).join('/')}; a task can only cover open or in-progress requirements.` }
      : undefined
  },
]

export function checkGates(state: GuardianState, action: GateAction): void {
  for (const gate of gates) {
    const failure = gate(state, action)
    if (failure) throw new GuardianError(failure.code, failure.message)
  }
}

const errnoCode = (error: unknown): string | undefined => {
  if (!error || typeof error !== 'object' || !('code' in error)) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}
const comparable = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p)
const isDshSegment = (segment: string): boolean => segment.replace(/[. ]+$/g, '').toLowerCase() === '.dsh'

function isInside(root: string, target: string): boolean {
  const rel = relative(comparable(root), comparable(target))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/** Canonicalizes existing path components; missing components keep their lexical suffix. */
async function canonicalPath(p: string, depth = 0): Promise<string> {
  if (depth > 40) {
    const error = new Error(`Too many symbolic link levels: ${p}`) as NodeJS.ErrnoException
    error.code = 'ELOOP'
    throw error
  }
  try {
    return await realpath(p)
  } catch (error) {
    const code = errnoCode(error)
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error
    let info
    try {
      info = await lstat(p)
    } catch (lstatError) {
      const lcode = errnoCode(lstatError)
      if (lcode !== 'ENOENT' && lcode !== 'ENOTDIR') throw lstatError
      const parent = dirname(p)
      if (parent === p) return p
      return join(await canonicalPath(parent, depth + 1), basename(p))
    }
    if (info.isSymbolicLink()) {
      const target = await readlink(p)
      return canonicalPath(resolve(dirname(p), target), depth + 1)
    }
    return resolve(p)
  }
}

const failure = (taskId: string, artifact: string | undefined, code: EvidenceFailure['code'], message: string): EvidenceFailure =>
  (artifact === undefined ? { taskId, code, message } : { taskId, artifact, code, message })

async function checkArtifact(root: string, taskId: string, artifact: unknown): Promise<EvidenceFailure | undefined> {
  if (typeof artifact !== 'string') {
    return failure(taskId, undefined, 'EVIDENCE_UNSAFE_PATH', `Artifact path must be a string, got ${typeof artifact}.`)
  }
  if (artifact === '~' || artifact.startsWith('~/') || artifact.startsWith('~\\')) {
    return failure(taskId, artifact, 'EVIDENCE_UNSAFE_PATH', `Unsafe artifact path: home-relative "~" paths are not allowed: ${JSON.stringify(artifact)}.`)
  }
  const problem = artifactPathProblem(artifact)
  if (problem) {
    return failure(taskId, artifact, 'EVIDENCE_UNSAFE_PATH', `Unsafe artifact path ${JSON.stringify(artifact)}: ${problem}`)
  }

  const absoluteRoot = resolve(root)
  const segments = artifact.split(/[\\/]+/)
  const resolved = resolve(absoluteRoot, ...segments)
  if (!isInside(absoluteRoot, resolved)) {
    return failure(taskId, artifact, 'EVIDENCE_UNSAFE_PATH', `Artifact path ${JSON.stringify(artifact)} escapes the project root.`)
  }
  const realRoot = await realpath(absoluteRoot).catch(() => absoluteRoot)
  let canonical: string
  try {
    canonical = await canonicalPath(resolved)
  } catch (error) {
    const code = errnoCode(error)
    if (code === 'ELOOP') {
      return failure(taskId, artifact, 'EVIDENCE_UNSAFE_PATH', `Artifact path ${JSON.stringify(artifact)} crosses too many symbolic links.`)
    }
    return failure(taskId, artifact, 'EVIDENCE_UNREADABLE', `Artifact ${JSON.stringify(artifact)} could not be resolved (${code ?? 'unknown error'}).`)
  }
  if (!isInside(realRoot, canonical)) {
    return failure(taskId, artifact, 'EVIDENCE_UNSAFE_PATH', `Artifact path ${JSON.stringify(artifact)} resolves outside the project root.`)
  }
  const relativeCanonical = relative(comparable(realRoot), comparable(canonical))
  if (relativeCanonical.split(/[\\/]+/).some(isDshSegment)) {
    return failure(taskId, artifact, 'EVIDENCE_UNSAFE_PATH', `Artifact path ${JSON.stringify(artifact)} resolves inside ".dsh".`)
  }

  let stats
  try {
    stats = await stat(canonical)
  } catch (error) {
    const code = errnoCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return failure(taskId, artifact, 'EVIDENCE_MISSING', `Artifact ${JSON.stringify(artifact)} is missing.`)
    }
    return failure(taskId, artifact, 'EVIDENCE_UNREADABLE', `Artifact ${JSON.stringify(artifact)} could not be accessed (${code ?? 'unknown error'}).`)
  }
  if (!stats.isFile()) {
    return failure(taskId, artifact, 'EVIDENCE_NOT_FILE', `Artifact ${JSON.stringify(artifact)} is not a regular file.`)
  }
  if (stats.size === 0) {
    return failure(taskId, artifact, 'EVIDENCE_EMPTY', `Artifact ${JSON.stringify(artifact)} is empty (0 bytes).`)
  }
  try {
    await access(canonical, constants.R_OK)
    const handle = await open(canonical, 'r')
    await handle.close()
  } catch (error) {
    const code = errnoCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return failure(taskId, artifact, 'EVIDENCE_MISSING', `Artifact ${JSON.stringify(artifact)} is missing.`)
    }
    return failure(taskId, artifact, 'EVIDENCE_UNREADABLE', `Artifact ${JSON.stringify(artifact)} is not readable (${code ?? 'unknown error'}).`)
  }
  return undefined
}

/**
 * Deterministic evidence gate: pure read-only check of every declared artifact of every
 * task that declares artifacts. Tasks without artifacts (including acceptance-only tasks)
 * produce no failures.
 */
export async function evidence(root: string, state: GuardianState): Promise<EvidenceResult> {
  const failures: EvidenceFailure[] = []
  for (const task of state.tasks) {
    if (task.artifacts === undefined) continue
    if (!Array.isArray(task.artifacts)) {
      failures.push(failure(task.id, undefined, 'EVIDENCE_UNSAFE_PATH', 'Declared artifacts must be an array of project-relative paths.'))
      continue
    }
    for (const artifact of task.artifacts) {
      const problem = await checkArtifact(root, task.id, artifact)
      if (problem) failures.push(problem)
    }
  }
  return { ok: failures.length === 0, failures }
}

export function formatEvidenceFailures(failures: EvidenceFailure[]): string {
  if (failures.length === 0) return 'Evidence gate passed.'
  const items = failures.map((item) =>
    `${item.taskId}${item.artifact !== undefined ? ` artifact ${JSON.stringify(item.artifact)}` : ''} [${item.code}] ${item.message}`)
  return `Evidence gate failed: ${items.join('; ')}`
}
