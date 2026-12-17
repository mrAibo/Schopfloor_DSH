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

async function resolveRequestRoot(
  guardian: RequirementGuardian, session: string | null, resolveSessionRoot?: SessionRootResolver,
): Promise<string | undefined> {
  if (session === null) return guardian.lastRoot()
  if (session === '') return undefined
  return (await resolveSessionRoot?.(session)) ?? guardian.rootForSession(session)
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
      const root = await resolveRequestRoot(guardian, session, resolveSessionRoot)
      const state = root ? ((await guardian.status(root)) ?? null) : null
      send(res, 200, { ok: true, value: { root: root ?? null, state } })
    } catch (e) {
      send(res, 500, { ok: false, error: { code: (e as { code?: string }).code ?? 'internal', message: (e as Error).message } })
    }
  }
}

type EventReq = HttpReq & { on?(event: 'close' | 'aborted', listener: () => void): unknown }
type EventRes = HttpRes & {
  write?(chunk: string): unknown
  flushHeaders?(): void
  on?(event: 'close', listener: () => void): unknown
}

/**
 * `GET /guardian/api/events?session=<id>` → SSE stream of the same `{ ok, value }`
 * payload as `/guardian/api/state`. Sends the current state on connect and then one
 * frame after every successful state change (and after a session root becomes known).
 */
export function createEventsHandler(guardian: RequirementGuardian, resolveSessionRoot?: SessionRootResolver) {
  return (req: EventReq, res: EventRes): void => {
    if (req.method !== 'GET') return send(res, 405, { ok: false, error: { code: 'method-error', message: 'GET only' } })
    if (typeof res.write !== 'function') {
      return send(res, 500, { ok: false, error: { code: 'stream-unsupported', message: 'SSE is not supported by this response' } })
    }
    const session = new URL(req.url ?? '/', 'http://dsh.internal').searchParams.get('session')
    res.statusCode = 200
    res.setHeader('content-type', 'text/event-stream; charset=utf-8')
    res.setHeader('cache-control', 'no-cache, no-transform')
    res.setHeader('connection', 'keep-alive')
    res.setHeader('x-accel-buffering', 'no')

    let closed = false
    let lastPayload = ''
    let unsubscribe: (() => void) | undefined
    let timer: ReturnType<typeof setInterval> | undefined
    let queue = Promise.resolve()
    const write = (chunk: string): boolean => {
      if (closed || typeof res.write !== 'function') return false
      try {
        res.write(chunk)
        return true
      } catch {
        close()
        return false
      }
    }
    const writePayload = (payload: unknown): void => {
      const body = JSON.stringify(payload)
      if (body === lastPayload) return
      lastPayload = body
      write(`data: ${body}\n\n`)
    }
    const sendCurrent = async (eventRoot?: string): Promise<void> => {
      if (closed) return
      try {
        const root = await resolveRequestRoot(guardian, session, resolveSessionRoot)
        if (eventRoot !== undefined && root !== eventRoot) return
        const state = root ? ((await guardian.status(root)) ?? null) : null
        if (!closed) writePayload({ ok: true, value: { root: root ?? null, state } })
      } catch (e) {
        if (!closed) writePayload({ ok: false, error: { code: (e as { code?: string }).code ?? 'internal', message: (e as Error).message } })
      }
    }
    const schedule = (eventRoot?: string): void => {
      queue = queue.then(() => sendCurrent(eventRoot)).catch(() => undefined)
    }
    function close(): void {
      if (closed) return
      closed = true
      if (timer) clearInterval(timer)
      unsubscribe?.()
    }

    write(': connected\n\n')
    req.on?.('close', close)
    req.on?.('aborted', close)
    res.on?.('close', close)
    unsubscribe = guardian.subscribe((root) => schedule(root))
    timer = setInterval(() => { write(': ping\n\n') }, 15_000)
    timer.unref?.()
    schedule()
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
  const resolver = sessionRootResolver(ctx)
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: '/guardian/api/state',
      handler: createStateHandler(guardian, resolver),
    }),
    'dsh-requirement-guardian: /guardian/api/state',
  )
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: '/guardian/api/events',
      handler: createEventsHandler(guardian, resolver),
    }),
    'dsh-requirement-guardian: /guardian/api/events',
  )
}
