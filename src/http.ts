import type { HttpReq, HttpRes, PluginCtx } from './dsh.js'
import type { RequirementGuardian } from './service.js'

function send(res: HttpRes, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

/** `GET /guardian/api/state?session=<id>` → `{ ok, value: { root, state | null } }`. */
export function createStateHandler(guardian: RequirementGuardian) {
  return async (req: HttpReq, res: HttpRes): Promise<void> => {
    if (req.method !== 'GET') return send(res, 405, { ok: false, error: { code: 'method-error', message: 'GET only' } })
    try {
      const session = new URL(req.url ?? '/', 'http://dsh.internal').searchParams.get('session')
      // An explicit session must never fall back to another project's root.
      const root = session === null ? guardian.lastRoot() : guardian.rootForSession(session)
      const state = root ? ((await guardian.status(root)) ?? null) : null
      send(res, 200, { ok: true, value: { root: root ?? null, state } })
    } catch (e) {
      send(res, 500, { ok: false, error: { code: (e as { code?: string }).code ?? 'internal', message: (e as Error).message } })
    }
  }
}

export function registerHttp(ctx: PluginCtx, guardian: RequirementGuardian): void {
  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: '/guardian/api/state', handler: createStateHandler(guardian) }),
    'dsh-requirement-guardian: /guardian/api/state',
  )
}
