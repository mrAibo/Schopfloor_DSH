import type { AgentsLike, HttpReq, HttpRes, PluginCtx, WorkspaceFilesLike } from './dsh.js'
import type { RequirementGuardian } from './service.js'
import { findProjectRoot } from './store.js'

function send(res: HttpRes, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

export type SessionRootResolver = (sessionId: string) => string | undefined | Promise<string | undefined>

/**
 * `GET /guardian/api/state?session=<id>` → `{ ok, value: { root, state | null } }`.
 * An explicit `session` (even an unknown one) never falls back to `lastRoot()`: that would show
 * another project's manifest. Requests without `session` keep the legacy `lastRoot()` behaviour.
 */
export function createStateHandler(
  guardian: RequirementGuardian,
  resolveSessionRoot?: SessionRootResolver,
) {
  return async (req: HttpReq, res: HttpRes): Promise<void> => {
    if (req.method !== 'GET') return send(res, 405, { ok: false, error: { code: 'method-error', message: 'GET only' } })
    try {
      const session = new URL(req.url ?? '/', 'http://dsh.internal').searchParams.get('session')
      let root: string | undefined
      if (session === null) root = guardian.lastRoot()
      else if (session) root = (await resolveSessionRoot?.(session)) ?? guardian.rootForSession(session)
      // `?session=` (empty) is an explicit unknown session: it must not fall back to lastRoot().
      const state = root ? ((await guardian.status(root)) ?? null) : null
      send(res, 200, { ok: true, value: { root: root ?? null, state } })
    } catch (e) {
      send(res, 500, { ok: false, error: { code: (e as { code?: string }).code ?? 'internal', message: (e as Error).message } })
    }
  }
}

export function registerHttp(ctx: PluginCtx, guardian: RequirementGuardian): void {
  const resolveSessionRoot: SessionRootResolver = async (sessionId) => {
    const agents = ctx.get('agents') as AgentsLike | undefined
    if (agents) {
      try {
        const agent = agents.get(sessionId)
        // DSH workingDirectory.get() expects the real Session object, not `{ id }`.
        if (agent) return findProjectRoot(ctx.workingDirectory.get(agent.session))
      } catch { /* live session is not available through DSH services */ }
    }
    const workspaceFiles = ctx.get('workspaceFiles') as WorkspaceFilesLike | undefined
    if (workspaceFiles) {
      try {
        const scope = await workspaceFiles.scopeOf(sessionId)
        if (scope?.workspaceRoot) return findProjectRoot(scope.workspaceRoot)
      } catch { /* unknown or not-yet-saved session */ }
    }
    return undefined
  }
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: '/guardian/api/state', handler: createStateHandler(guardian, resolveSessionRoot) }),
    'dsh-requirement-guardian: /guardian/api/state',
  )
}
