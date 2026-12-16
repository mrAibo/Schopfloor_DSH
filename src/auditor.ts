import { realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { AgentLike, AgentPresetsLike, SessionLike } from './dsh.js'
import { findProjectRoot } from './store.js'

/** Agent preset used only for the blind acceptance auditor. */
export const AUDITOR_PRESET = 'guardian-auditor'
/** The only tools available to the auditor; everything else is denied here. */
export const AUDITOR_TOOLS = ['read', 'glob', 'grep'] as const

export interface AuditToolExec {
  name: string
  arguments?: unknown
  agent?: AgentLike
}

export interface AuditDirs {
  root: string
  cwd: string
}

export interface AuditorGuardCtx {
  tools: { guard(guard: (exec: AuditToolExec) => string | undefined): () => void }
  workingDirectory: { get(session: SessionLike): string }
  agentPresets: AgentPresetsLike
  effect(fn: () => (() => void) | void, label?: string): unknown
}

const isWindows = process.platform === 'win32'
const comparable = (p: string): string => (isWindows ? p.toLowerCase() : p)
const isArgs = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const strArg = (args: Record<string, unknown>, key: string): string | undefined => {
  const value = args[key]
  return typeof value === 'string' ? value : undefined
}
const segments = (p: string): string[] => p.split(/[\\/]+/)
const hasDshSegment = (p: string): boolean => segments(p).some((part) => part.toLowerCase() === '.dsh')
const hasParentSegment = (p: string): boolean => segments(p).some((part) => part === '..')

function canonical(p: string): string {
  try {
    return realpathSync(p)
  } catch {
    return p
  }
}

function isInside(root: string, target: string): boolean {
  const rel = relative(comparable(root), comparable(target))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

function checkPath(raw: string, dirs: AuditDirs, allowRoot: boolean): string | undefined {
  if (raw.trim() === '') return 'the path must not be empty.'
  // DSH's fs backend expands a leading "~" to the host home directory. Reject it here
  // before resolving against the project, or it would pass the containment check and
  // then open a file outside the project.
  if (raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\')) {
    return 'home-relative `~` paths are off limits to the blind acceptance auditor.'
  }
  if (hasDshSegment(raw)) return 'the `.dsh/` directory is off limits to the blind acceptance auditor.'
  const resolved = isAbsolute(raw) ? raw : resolve(dirs.cwd, raw)
  const realRoot = canonical(dirs.root)
  const realPath = canonical(resolved)
  if (!isInside(realRoot, realPath)) return `the path "${raw}" is outside the project root.`
  const rel = relative(comparable(realRoot), comparable(realPath))
  if (hasDshSegment(rel)) return 'the `.dsh/` directory is off limits to the blind acceptance auditor.'
  if (!allowRoot && comparable(realPath) === comparable(realRoot)) {
    return 'the project root itself is not allowed here; name a path inside the project.'
  }
  return undefined
}

/**
 * Rights-based boundary for the auditor: only read/glob/grep, only inside the project,
 * never `.dsh/`. glob may list the project root (file names only); grep must name a
 * subdirectory/file because a root-wide content search could read `.dsh/guardian-state.json`.
 */
export function checkAuditorTool(exec: AuditToolExec, dirs: AuditDirs | undefined): string | undefined {
  const tool = exec.name
  if (!(AUDITOR_TOOLS as readonly string[]).includes(tool)) {
    return `the blind acceptance auditor is read-only and may only call ${AUDITOR_TOOLS.join(', ')}; tool "${tool}" is not allowed.`
  }
  if (!dirs) return 'the blind acceptance auditor could not determine the project root, so its tools are disabled.'
  const args = isArgs(exec.arguments) ? exec.arguments : {}
  if (tool === 'read') {
    const file = strArg(args, 'file_path')
    if (file === undefined) return 'read requires a string file_path.'
    return checkPath(file, dirs, false)
  }
  if (tool === 'glob') {
    const pattern = strArg(args, 'pattern')
    if (pattern === undefined) return 'glob requires a string pattern.'
    if (hasDshSegment(pattern) || hasParentSegment(pattern)) {
      return 'glob patterns may not reference `.dsh/` or parent directories.'
    }
    const path = args.path
    if (path === undefined) return undefined
    if (typeof path !== 'string') return 'glob path must be a string.'
    return checkPath(path, dirs, true)
  }
  const include = args.include
  if (typeof include === 'string' && (hasDshSegment(include) || hasParentSegment(include))) {
    return 'grep include may not reference `.dsh/` or parent directories.'
  }
  const path = args.path
  if (path === undefined) return 'grep must name a path inside the project; the project root is not searchable because it contains `.dsh/`.'
  if (typeof path !== 'string') return 'grep path must be a string.'
  return checkPath(path, dirs, false)
}

/** The caller's live preset is authoritative; a recorded session preset is the fallback. */
export function agentPresetOf(exec: AuditToolExec, presets: AgentPresetsLike | undefined): string | undefined {
  const agent = exec.agent
  if (!agent || !presets) return undefined
  if (agent.ctx !== undefined && typeof presets.composedPreset === 'function') {
    try {
      const live = presets.composedPreset(agent.ctx)
      if (typeof live === 'string' && live !== '') return live
    } catch {
      // Fall through to the recorded preset; unknown identity must not block other agents.
    }
  }
  if (typeof presets.presetForSession === 'function') {
    try {
      const recorded = presets.presetForSession(agent.session)
      if (typeof recorded === 'string' && recorded !== '') return recorded
    } catch {
      // Unknown identity is not positively the auditor.
    }
  }
  return undefined
}

export function isAuditorExec(exec: AuditToolExec, presets: AgentPresetsLike | undefined): boolean {
  return agentPresetOf(exec, presets) === AUDITOR_PRESET
}

export const inject = ['tools', 'workingDirectory', 'agentPresets']

export function apply(ctx: AuditorGuardCtx): void {
  const dirsFor = (exec: AuditToolExec): AuditDirs | undefined => {
    if (!exec.agent) return undefined
    try {
      const cwd = ctx.workingDirectory.get(exec.agent.session)
      return { root: findProjectRoot(cwd), cwd }
    } catch {
      return undefined
    }
  }
  ctx.effect(
    () => ctx.tools.guard((exec) =>
      isAuditorExec(exec, ctx.agentPresets) ? checkAuditorTool(exec, dirsFor(exec)) : undefined,
    ),
    'dsh-requirement-guardian: auditor rights guard',
  )
}
