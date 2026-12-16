import type { AgentsLike, HttpReq, HttpRes, PluginCtx, WorkspaceFilesLike } from './dsh.js'
import type { RequirementGuardian } from './service.js'
import { findProjectRoot } from './store.js'

export type SessionRootResolver = (sessionId: string) => string | undefined | Promise<string | undefined>

function send(res: HttpRes, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

/**
 * `GET /guardian/api/state?session=<id>` → `{ ok, value: { root, state | null } }`.
 * Явный `session` не откатывается на `lastRoot()`: сначала спрашиваем DSH (живой агент или
 * сохранённая сессия), затем — карту сессий, выученную вызовами `guardian_*`.
 */
export function createStateHandler(guardian: RequirementGuardian, resolveSessionRoot?: SessionRootResolver) {
  return async (req: HttpReq, res: HttpRes): Promise<void> => {
    if (req.method !== 'GET') return send(res, 405, { ok: false, error: { code: 'method-error', message: 'GET only' } })
    try {
      const session = new URL(req.url ?? '/', 'http://dsh.internal').searchParams.get('session')
      // An explicit session must never fall back to another project's root.
      const root = session === null
        ? guardian.lastRoot()
        : session === ''
          ? undefined
          : ((await resolveSessionRoot?.(session)) ?? guardian.rootForSession(session))
      const state = root ? ((await guardian.status(root)) ?? null) : null
      send(res, 200, { ok: true, value: { root: root ?? null, state } })
    } catch (e) {
      send(res, 500, { ok: false, error: { code: (e as { code?: string }).code ?? 'internal', message: (e as Error).message } })
    }
  }
}

/** Корень проекта по id сессии: живой агент → его working directory, иначе DSH ищет сохранённую сессию. */
function sessionRootResolver(ctx: PluginCtx): SessionRootResolver {
  return async (sessionId) => {
    const agents = ctx.get('agents') as Partial<AgentsLike> | undefined
    if (agents && typeof agents.get === 'function') {
      try {
        const agent = agents.get(sessionId)
        if (agent?.session) return findProjectRoot(ctx.workingDirectory.get(agent.session))
      } catch {
        // Неизвестный живой агент или устаревшая запись не должны мешать поиску сохранённой сессии.
      }
    }
    const workspaceFiles = ctx.get('workspaceFiles') as Partial<WorkspaceFilesLike> | undefined
    if (workspaceFiles && typeof workspaceFiles.scopeOf === 'function') {
      try {
        const scope = await workspaceFiles.scopeOf(sessionId)
        if (scope && scope.workspaceRoot) return findProjectRoot(scope.workspaceRoot)
      } catch {
        // Неизвестная сессия или сбой поиска — это отсутствие scope, а не HTTP 500.
      }
    }
    return undefined
  }
}

export function registerHttp(ctx: PluginCtx, guardian: RequirementGuardian): void {
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: '/guardian/api/state',
      handler: createStateHandler(guardian, sessionRootResolver(ctx)),
    }),
    'dsh-requirement-guardian: /guardian/api/state',
  )
}
