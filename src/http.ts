import { isIPv4, isIPv6 } from 'node:net'
import type { AgentLike, AgentsLike, HttpHeaders, HttpReq, HttpRes, PluginCtx, WorkspaceFilesLike } from './dsh.js'
import { runBlindAcceptance, type TaskRunner } from './orchestrator.js'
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

// ---------------------------------------------------------------------------
// Request trust: Host allowlist, Fetch Metadata and same-origin Origin checks.
// Pure functions, applied by every route handler before any state is read.
// ---------------------------------------------------------------------------

/** Parsed `host[:port]` authority (no scheme, path, userinfo or whitespace). */
export interface ParsedAuthority {
  /** Canonical lowercase hostname; IPv6 addresses are stored without brackets. */
  hostname: string
  /** Explicit port as a canonical decimal string, when present. */
  port?: string
  /** Canonical lowercase authority (`host` or `[ipv6]`, optionally `:port`). */
  authority: string
}

const HOSTNAME_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i

function canonicalIPv6(raw: string): string | undefined {
  if (!isIPv6(raw)) return undefined
  try {
    const host = new URL(`http://[${raw}]/`).hostname
    if (!host.startsWith('[') || !host.endsWith(']')) return undefined
    return host.slice(1, -1).toLowerCase()
  } catch {
    return undefined
  }
}

function validPortText(raw: string): boolean {
  if (!/^[1-9]\d{0,4}$/.test(raw)) return false
  return Number(raw) <= 65535
}

/**
 * Strictly parse an HTTP authority `host[:port]`: hostname or IPv4 without
 * brackets, IPv6 in brackets, and an optional decimal port in 1..65535.
 * Returns `undefined` for anything else (scheme, path, userinfo, spaces, etc.).
 */
export function parseAuthority(raw: string): ParsedAuthority | undefined {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 300) return undefined
  if (/[\s/\\?#@]/.test(raw)) return undefined
  let hostname: string
  let port: string | undefined
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']')
    if (end < 0) return undefined
    const canonical = canonicalIPv6(raw.slice(1, end))
    if (!canonical) return undefined
    hostname = canonical
    const rest = raw.slice(end + 1)
    if (rest !== '') {
      if (!rest.startsWith(':')) return undefined
      port = rest.slice(1)
    }
  } else {
    const parts = raw.split(':')
    if (parts.length > 2) return undefined
    const host = parts[0] ?? ''
    if (isIPv4(host)) {
      hostname = host
    } else if (/^[0-9.]+$/.test(host)) {
      return undefined
    } else if (host.length <= 253 && host.split('.').every((label) => HOSTNAME_LABEL.test(label))) {
      hostname = host.toLowerCase()
    } else {
      return undefined
    }
    if (parts.length === 2) port = parts[1]
  }
  if (port !== undefined && !validPortText(port)) return undefined
  const displayHost = hostname.includes(':') ? `[${hostname}]` : hostname
  return port === undefined
    ? { hostname, authority: displayHost }
    : { hostname, port, authority: `${displayHost}:${port}` }
}

function isLoopbackAuthority(authority: ParsedAuthority): boolean {
  if (authority.hostname === 'localhost') return true
  if (isIPv4(authority.hostname)) return authority.hostname.split('.')[0] === '127'
  if (isIPv6(authority.hostname)) return authority.hostname === '::1'
  return false
}

function isTrustedHost(authority: ParsedAuthority, trustedHosts: readonly string[] | undefined): boolean {
  if (!trustedHosts) return false
  for (const entry of trustedHosts) {
    const allowed = parseAuthority(entry)
    if (!allowed) continue
    if (allowed.hostname !== authority.hostname) continue
    // An allowlist entry with a port only trusts that exact port; an entry
    // without a port trusts the host on any port (like loopback names do).
    if (allowed.port !== undefined && allowed.port !== authority.port) continue
    return true
  }
  return false
}

interface HeaderValues {
  present: boolean
  values: string[]
  invalid: boolean
}

/** Case-insensitive header lookup; repeated header names are collected together. */
function headerValues(headers: HttpHeaders | undefined, name: string): HeaderValues {
  if (!headers || typeof headers !== 'object') return { present: false, values: [], invalid: false }
  const values: string[] = []
  let present = false
  let invalid = false
  for (const [key, raw] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue
    if (raw === undefined) continue
    present = true
    if (typeof raw === 'string') {
      values.push(raw)
    } else if (Array.isArray(raw)) {
      if (raw.every((item): item is string => typeof item === 'string')) values.push(...raw)
      else invalid = true
    } else {
      invalid = true
    }
  }
  return { present, values, invalid }
}

/** Extract the raw authority of an Origin header (`http://host[:port]` only). */
function originAuthorityText(raw: string): string | undefined {
  if (raw.length === 0 || /\s/.test(raw)) return undefined
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return undefined
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
  const schemeEnd = raw.indexOf('://')
  if (schemeEnd < 0) return undefined
  const rest = raw.slice(schemeEnd + 3)
  if (rest.length === 0 || /[/?#@\\]/.test(rest)) return undefined
  return parseAuthority(rest)?.authority
}

export type RequestTrustFailure =
  | 'host-missing'
  | 'host-invalid'
  | 'host-not-trusted'
  | 'header-invalid'
  | 'cross-site'
  | 'origin-invalid'
  | 'origin-mismatch'

export type RequestTrustResult =
  | { ok: true }
  | { ok: false; code: RequestTrustFailure; message: string }

export interface RequestTrustOptions {
  /** Explicit allowlist of `host[:port]` authorities in addition to loopback. */
  trustedHosts?: readonly string[]
}

/**
 * Pure request-trust check:
 * - `Host` is required and must be a valid authority whose hostname is loopback
 *   (`localhost`, `127.0.0.0/8`, `::1`) or listed in `trustedHosts`;
 * - `Sec-Fetch-Site` must not be `cross-site`;
 * - when `Origin` is present, its authority (host and explicit port) must equal
 *   the authority from `Host`.
 */
export function checkRequestTrust(headers: HttpHeaders | undefined, options: RequestTrustOptions = {}): RequestTrustResult {
  const hostHeaders = headerValues(headers, 'host')
  if (!hostHeaders.present) return { ok: false, code: 'host-missing', message: 'Host header is required.' }
  if (hostHeaders.invalid || hostHeaders.values.length !== 1) {
    return { ok: false, code: 'host-invalid', message: 'Host header must be a single valid host[:port] authority.' }
  }
  const host = parseAuthority(hostHeaders.values[0] ?? '')
  if (!host) return { ok: false, code: 'host-invalid', message: 'Host header must be a single valid host[:port] authority.' }
  if (!isLoopbackAuthority(host) && !isTrustedHost(host, options.trustedHosts)) {
    return { ok: false, code: 'host-not-trusted', message: 'Host is not a loopback host or a trusted host.' }
  }

  const site = headerValues(headers, 'sec-fetch-site')
  if (site.present) {
    if (site.invalid) return { ok: false, code: 'header-invalid', message: 'Sec-Fetch-Site header is invalid.' }
    const tokens = site.values.flatMap((value) => value.split(',')).map((value) => value.trim().toLowerCase())
    if (tokens.includes('cross-site')) {
      return { ok: false, code: 'cross-site', message: 'Cross-site requests are not allowed.' }
    }
  }

  const origin = headerValues(headers, 'origin')
  if (origin.present) {
    if (origin.invalid || origin.values.length !== 1) {
      return { ok: false, code: 'origin-invalid', message: 'Origin header is invalid.' }
    }
    const rawOrigin = origin.values[0] ?? ''
    const originAuthority = originAuthorityText(rawOrigin)
    if (!originAuthority) return { ok: false, code: 'origin-invalid', message: 'Origin header is invalid.' }
    if (originAuthority !== host.authority) {
      return { ok: false, code: 'origin-mismatch', message: 'Origin does not match the Host authority.' }
    }
  }

  return { ok: true }
}

export interface HttpRouteOptions extends RequestTrustOptions {}

export interface RegisterHttpOptions extends HttpRouteOptions {
  /** Concurrent SSE connections allowed per session (default 8). */
  maxConnectionsPerSession?: number
  /** Runner used by the explicit user action "Blind acceptance". */
  runner?: TaskRunner
}

function rejectUntrusted(req: HttpReq, res: HttpRes, options: HttpRouteOptions): boolean {
  const trust = checkRequestTrust(req.headers, options)
  if (trust.ok) return false
  send(res, 403, { ok: false, error: { code: trust.code, message: trust.message } })
  return true
}

/** JSON bodies for the sidebar's explicit user actions are capped at 1 MiB. */
export const MAX_JSON_BODY_BYTES = 1024 * 1024

class HttpRequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
    this.name = 'HttpRequestError'
  }
}

function readJsonObject(req: HttpReq): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    if (typeof req.on !== 'function') {
      reject(new HttpRequestError(400, 'invalid-request', 'Request body is not readable.'))
      return
    }
    const contentType = headerValues(req.headers, 'content-type')
    if (contentType.invalid || contentType.values.length > 1
      || (contentType.present && !/^application\/json(?:\s*;|$)/i.test((contentType.values[0] ?? '').trim()))) {
      reject(new HttpRequestError(415, 'unsupported-media-type', 'Request body must be application/json.'))
      return
    }
    const declaredLength = headerValues(req.headers, 'content-length')
    if (declaredLength.values.length === 1) {
      const length = Number(declaredLength.values[0])
      if (Number.isFinite(length) && length > MAX_JSON_BODY_BYTES) {
        reject(new HttpRequestError(413, 'payload-too-large', `Request body is too large (limit ${MAX_JSON_BODY_BYTES} bytes).`))
        return
      }
    }
    let settled = false
    let size = 0
    const chunks: Buffer[] = []
    const cleanup = (): void => {
      req.off?.('data', onData)
      req.off?.('end', onEnd)
      req.off?.('aborted', onAborted)
      req.off?.('error', onError)
    }
    const fail = (status: number, code: string, message: string): void => {
      if (settled) return
      settled = true
      cleanup()
      reject(new HttpRequestError(status, code, message))
    }
    const onData = (chunk: Uint8Array | string): void => {
      if (settled) return
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk)
      size += buffer.length
      if (size > MAX_JSON_BODY_BYTES) {
        fail(413, 'payload-too-large', `Request body is too large (limit ${MAX_JSON_BODY_BYTES} bytes).`)
        return
      }
      chunks.push(buffer)
    }
    const onEnd = (): void => {
      if (settled) return
      settled = true
      cleanup()
      const raw = Buffer.concat(chunks).toString('utf8')
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        reject(new HttpRequestError(400, 'invalid-request', 'Request body must be valid JSON.'))
        return
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        reject(new HttpRequestError(400, 'invalid-request', 'JSON body must be an object.'))
        return
      }
      resolve(parsed as Record<string, unknown>)
    }
    const onAborted = (): void => fail(400, 'invalid-request', 'Request body was aborted.')
    const onError = (): void => fail(400, 'invalid-request', 'Request body could not be read.')
    req.on('data', onData)
    req.on('end', onEnd)
    req.on?.('aborted', onAborted)
    req.on?.('error', onError)
  })
}

function rejectUnknownFields(body: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) {
      throw new HttpRequestError(400, 'invalid-request', `Unknown request field: ${key}.`)
    }
  }
}

function requireStringField(body: Record<string, unknown>, key: string): string {
  const value = body[key]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new HttpRequestError(400, 'invalid-request', `Field "${key}" must be a non-empty string.`)
  }
  return value
}

function guardianErrorStatus(code: string | undefined): number {
  if (code === 'MANIFEST_EXISTS' || code === 'ACCEPTANCE_RUNNING' || code === 'ACCEPTANCE_STOPPED') return 409
  if (code === 'NO_MANIFEST' || code === 'UNKNOWN_REQUIREMENT') return 404
  return 400
}

type MutationRunner = (root: string, body: Record<string, unknown>) => Promise<unknown>

function createMutationHandler(
  guardian: RequirementGuardian,
  resolveSessionRoot: SessionRootResolver | undefined,
  options: HttpRouteOptions,
  run: MutationRunner,
) {
  return async (req: HttpReq, res: HttpRes): Promise<void> => {
    if (req.method !== 'POST') return send(res, 405, { ok: false, error: { code: 'method-error', message: 'POST only' } })
    if (rejectUntrusted(req, res, options)) return
    try {
      const body = await readJsonObject(req)
      const session = requireStringField(body, 'session')
      const root = await resolveRequestRoot(guardian, session, resolveSessionRoot)
      if (!root) throw new HttpRequestError(404, 'session-not-found', 'No project is attached to this session.')
      const value = await run(root, body)
      send(res, 200, { ok: true, value })
    } catch (e) {
      if (e instanceof HttpRequestError) {
        return send(res, e.status, { ok: false, error: { code: e.code, message: e.message } })
      }
      const code = (e as { code?: string }).code
      const status = httpStatusForError(code)
      send(res, status, { ok: false, error: { code: code ?? 'internal', message: (e as Error).message } })
    }
  }
}

function httpStatusForError(code: string | undefined): number {
  return guardianErrorStatus(code)
}

/**
 * `POST /guardian/api/init` with `{ session, text }` — explicit user action
 * from the tab's empty state. Never replaces an existing manifest.
 */
export function createInitHandler(
  guardian: RequirementGuardian, resolveSessionRoot?: SessionRootResolver, options: HttpRouteOptions = {},
) {
  return createMutationHandler(guardian, resolveSessionRoot, options, async (root, body) => {
    rejectUnknownFields(body, ['session', 'text'])
    const text = requireStringField(body, 'text')
    const state = await guardian.init(root, text, { replace: false })
    return { root, state }
  })
}

/** `POST /guardian/api/requirement` with `{ session, text }` — explicit user action. */
export function createAddRequirementHandler(
  guardian: RequirementGuardian, resolveSessionRoot?: SessionRootResolver, options: HttpRouteOptions = {},
) {
  return createMutationHandler(guardian, resolveSessionRoot, options, async (root, body) => {
    rejectUnknownFields(body, ['session', 'text'])
    const text = requireStringField(body, 'text')
    const added = await guardian.addRequirements(root, text)
    return { root, added }
  })
}

/** `POST /guardian/api/requirement-done` with `{ session, id, note? }` — explicit user action. */
export function createConfirmDoneHandler(
  guardian: RequirementGuardian, resolveSessionRoot?: SessionRootResolver, options: HttpRouteOptions = {},
) {
  return createMutationHandler(guardian, resolveSessionRoot, options, async (root, body) => {
    rejectUnknownFields(body, ['session', 'id', 'note'])
    const id = requireStringField(body, 'id')
    if (body.note !== undefined && typeof body.note !== 'string') {
      throw new HttpRequestError(400, 'invalid-request', 'Field "note" must be a string.')
    }
    const requirement = await guardian.setRequirementStatus(root, id, 'done', body.note)
    return { root, requirement }
  })
}

/** `POST /guardian/api/requirement-cancel` with `{ session, id, note? }` — explicit user action. */
export function createCancelRequirementHandler(
  guardian: RequirementGuardian, resolveSessionRoot?: SessionRootResolver, options: HttpRouteOptions = {},
) {
  return createMutationHandler(guardian, resolveSessionRoot, options, async (root, body) => {
    rejectUnknownFields(body, ['session', 'id', 'note'])
    const id = requireStringField(body, 'id')
    if (body.note !== undefined && typeof body.note !== 'string') {
      throw new HttpRequestError(400, 'invalid-request', 'Field "note" must be a string.')
    }
    const requirement = await guardian.setRequirementStatus(root, id, 'cancelled', body.note)
    return { root, requirement }
  })
}

/**
 * `POST /guardian/api/blind-accept` with `{ session }` — explicit user action.
 * The audit runs in the live agent session; a stored session without a live
 * agent cannot start a subagent and is rejected with 409 instead.
 */
export function createBlindAcceptHandler(
  guardian: RequirementGuardian,
  runner: TaskRunner | undefined,
  resolveLiveAgent: (session: string) => AgentLike | undefined,
  resolveSessionRoot?: SessionRootResolver,
  options: HttpRouteOptions = {},
) {
  return createMutationHandler(guardian, resolveSessionRoot, options, async (root, body) => {
    rejectUnknownFields(body, ['session'])
    if (!runner) {
      throw new HttpRequestError(503, 'blind-accept-unavailable', 'Blind acceptance is unavailable in this host.')
    }
    const session = requireStringField(body, 'session')
    const agent = resolveLiveAgent(session)
    if (!agent) {
      throw new HttpRequestError(409, 'agent-unavailable', 'Blind acceptance needs a live agent session.')
    }
    const report = await runBlindAcceptance(guardian, runner, root, { agent, signal: new AbortController().signal })
    if (!report) {
      throw new HttpRequestError(404, 'no-manifest', 'No manifest yet.')
    }
    return { root, acceptance: report }
  })
}

/** `POST /guardian/api/blind-accept-stop` with `{ session }` — stops the running acceptance of this project. */
export function createStopAcceptHandler(
  guardian: RequirementGuardian, resolveSessionRoot?: SessionRootResolver, options: HttpRouteOptions = {},
) {
  return createMutationHandler(guardian, resolveSessionRoot, options, async (root, body) => {
    rejectUnknownFields(body, ['session'])
    return { root, stopped: guardian.stopAcceptance(root) }
  })
}

/** Payload shared by the state and events routes; `acceptanceRunning` is present only while an audit runs. */
async function stateValue(guardian: RequirementGuardian, root: string | undefined): Promise<Record<string, unknown>> {
  const state = root ? ((await guardian.status(root)) ?? null) : null
  return { root: root ?? null, state, ...(root && guardian.isAcceptanceRunning(root) ? { acceptanceRunning: true } : {}) }
}

/**
 * `GET /guardian/api/state?session=<id>` → `{ ok, value: { root, state | null } }`.
 * Явный `session` не откатывается на `lastRoot()`: сначала спрашиваем DSH (живой агент или
 * сохранённая сессия), затем — карту сессий, выученную вызовами `guardian_*`.
 */
export function createStateHandler(
  guardian: RequirementGuardian, resolveSessionRoot?: SessionRootResolver, options: HttpRouteOptions = {},
) {
  return async (req: HttpReq, res: HttpRes): Promise<void> => {
    if (req.method !== 'GET') return send(res, 405, { ok: false, error: { code: 'method-error', message: 'GET only' } })
    if (rejectUntrusted(req, res, options)) return
    try {
      const session = new URL(req.url ?? '/', 'http://dsh.internal').searchParams.get('session')
      // An explicit session must never fall back to another project's root.
      const root = await resolveRequestRoot(guardian, session, resolveSessionRoot)
      send(res, 200, { ok: true, value: await stateValue(guardian, root) })
    } catch (e) {
      send(res, 500, { ok: false, error: { code: (e as { code?: string }).code ?? 'internal', message: (e as Error).message } })
    }
  }
}

export const DEFAULT_SSE_CONNECTIONS_PER_SESSION = 8
export const SSE_HEARTBEAT_MS = 15_000

export interface EventsHandlerOptions extends HttpRouteOptions {
  /** Concurrent SSE connections allowed per session (default 8). */
  maxConnectionsPerSession?: number
  /** Heartbeat interval in milliseconds (default 15000). */
  heartbeatMs?: number
}

/**
 * `GET /guardian/api/events?session=<id>` → SSE stream of the same `{ ok, value }`
 * payload as `/guardian/api/state`. Sends the current state on connect and then one
 * frame after every successful state change (and after a session root becomes known).
 */
export function createEventsHandler(
  guardian: RequirementGuardian, resolveSessionRoot?: SessionRootResolver, options: EventsHandlerOptions = {},
) {
  const maxConnections = typeof options.maxConnectionsPerSession === 'number'
    && Number.isSafeInteger(options.maxConnectionsPerSession) && options.maxConnectionsPerSession > 0
    ? options.maxConnectionsPerSession
    : DEFAULT_SSE_CONNECTIONS_PER_SESSION
  const heartbeatMs = typeof options.heartbeatMs === 'number'
    && Number.isFinite(options.heartbeatMs) && options.heartbeatMs > 0
    ? options.heartbeatMs
    : SSE_HEARTBEAT_MS
  const activeConnections = new Map<string, number>()

  return (req: HttpReq, res: HttpRes): void => {
    if (req.method !== 'GET') return send(res, 405, { ok: false, error: { code: 'method-error', message: 'GET only' } })
    if (rejectUntrusted(req, res, options)) return
    if (typeof res.write !== 'function') {
      return send(res, 500, { ok: false, error: { code: 'stream-unsupported', message: 'SSE is not supported by this response' } })
    }
    const session = new URL(req.url ?? '/', 'http://dsh.internal').searchParams.get('session')
    const slotKey = session === null ? '\u0000legacy' : `s:${session}`
    const open = activeConnections.get(slotKey) ?? 0
    if (open >= maxConnections) {
      return send(res, 429, {
        ok: false,
        error: { code: 'too-many-connections', message: `Too many SSE connections for this session (max ${maxConnections}).` },
      })
    }
    activeConnections.set(slotKey, open + 1)
    let released = false
    const release = (): void => {
      if (released) return
      released = true
      const current = activeConnections.get(slotKey)
      if (current === undefined || current <= 1) activeConnections.delete(slotKey)
      else activeConnections.set(slotKey, current - 1)
    }

    try {
      res.statusCode = 200
      res.setHeader('content-type', 'text/event-stream; charset=utf-8')
      res.setHeader('cache-control', 'no-cache, no-transform')
      res.setHeader('connection', 'keep-alive')
      res.setHeader('x-accel-buffering', 'no')
    } catch (e) {
      release()
      send(res, 500, { ok: false, error: { code: 'stream-setup-error', message: (e as Error).message } })
      return
    }

    let closed = false
    let lastPayload = ''
    let unsubscribe: (() => void) | undefined
    let timer: ReturnType<typeof setInterval> | undefined
    let queue = Promise.resolve()
    let pending: string | undefined
    let backpressured = false

    const noLongerWritable = (): boolean =>
      res.destroyed === true || res.writableEnded === true || res.writableFinished === true

    function close(): void {
      if (closed) return
      closed = true
      pending = undefined
      backpressured = false
      if (timer !== undefined) {
        clearInterval(timer)
        timer = undefined
      }
      if (unsubscribe !== undefined) {
        try { unsubscribe() } catch { /* already gone */ }
        unsubscribe = undefined
      }
      removeListeners()
      release()
    }

    function onClose(): void {
      close()
    }

    // Backpressure: wait for `drain` and keep at most the latest pending frame.
    function onDrain(): void {
      if (closed) return
      backpressured = false
      const chunk = pending
      pending = undefined
      if (chunk !== undefined) write(chunk)
    }

    function removeListeners(): void {
      req.off?.('close', onClose)
      req.off?.('aborted', onClose)
      req.off?.('error', onClose)
      res.off?.('close', onClose)
      res.off?.('finish', onClose)
      res.off?.('error', onClose)
      res.off?.('drain', onDrain)
    }

    function write(chunk: string): boolean {
      if (closed) return false
      if (noLongerWritable()) {
        close()
        return false
      }
      if (typeof res.write !== 'function') {
        close()
        return false
      }
      if (backpressured) {
        // Keep a single latest frame instead of an unbounded queue.
        pending = chunk
        return false
      }
      try {
        const accepted = res.write(chunk)
        if (accepted === false) {
          backpressured = true
          pending = undefined
        }
        return accepted !== false
      } catch {
        close()
        return false
      }
    }

    const writePayload = (payload: unknown): void => {
      if (closed) return
      const body = JSON.stringify(payload)
      if (body === lastPayload) return
      lastPayload = body
      if (backpressured) {
        pending = `data: ${body}\n\n`
        return
      }
      write(`data: ${body}\n\n`)
    }
    const sendCurrent = async (eventRoot?: string): Promise<void> => {
      if (closed) return
      try {
        const root = await resolveRequestRoot(guardian, session, resolveSessionRoot)
        if (eventRoot !== undefined && root !== eventRoot) return
        const value = await stateValue(guardian, root)
        if (!closed) writePayload({ ok: true, value })
      } catch (e) {
        if (!closed) writePayload({ ok: false, error: { code: (e as { code?: string }).code ?? 'internal', message: (e as Error).message } })
      }
    }
    const schedule = (eventRoot?: string): void => {
      if (closed) return
      queue = queue.then(() => sendCurrent(eventRoot)).catch(() => undefined)
    }

    req.on?.('close', onClose)
    req.on?.('aborted', onClose)
    req.on?.('error', onClose)
    res.on?.('close', onClose)
    res.on?.('finish', onClose)
    res.on?.('error', onClose)
    res.on?.('drain', onDrain)
    unsubscribe = guardian.subscribe((root) => schedule(root))
    timer = setInterval(() => {
      if (closed || backpressured) return
      if (noLongerWritable()) {
        close()
        return
      }
      write(': ping\n\n')
      // Picks up changes made outside this process, e.g. a repaired state file; unchanged payloads are not resent.
      schedule()
    }, heartbeatMs)
    timer.unref?.()

    write(': connected\n\n')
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

export function registerHttp(ctx: PluginCtx, guardian: RequirementGuardian, options: RegisterHttpOptions = {}): void {
  const resolver = sessionRootResolver(ctx)
  const liveAgent = (sessionId: string): AgentLike | undefined => {
    const agents = ctx.get('agents') as Partial<AgentsLike> | undefined
    if (!agents || typeof agents.get !== 'function') return undefined
    try {
      return agents.get(sessionId)
    } catch {
      return undefined
    }
  }
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: '/guardian/api/state',
      auth: 'required',
      handler: createStateHandler(guardian, resolver, options),
    }),
    '@mraibo/dsh-shopfloor: /guardian/api/state',
  )
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: '/guardian/api/events',
      auth: 'required',
      handler: createEventsHandler(guardian, resolver, options),
    }),
    '@mraibo/dsh-shopfloor: /guardian/api/events',
  )
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: '/guardian/api/init',
      auth: 'required',
      handler: createInitHandler(guardian, resolver, options),
    }),
    '@mraibo/dsh-shopfloor: /guardian/api/init',
  )
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: '/guardian/api/requirement',
      auth: 'required',
      handler: createAddRequirementHandler(guardian, resolver, options),
    }),
    '@mraibo/dsh-shopfloor: /guardian/api/requirement',
  )
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: '/guardian/api/requirement-done',
      auth: 'required',
      handler: createConfirmDoneHandler(guardian, resolver, options),
    }),
    '@mraibo/dsh-shopfloor: /guardian/api/requirement-done',
  )
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: '/guardian/api/requirement-cancel',
      auth: 'required',
      handler: createCancelRequirementHandler(guardian, resolver, options),
    }),
    '@mraibo/dsh-shopfloor: /guardian/api/requirement-cancel',
  )
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: '/guardian/api/blind-accept',
      auth: 'required',
      handler: createBlindAcceptHandler(guardian, options.runner, liveAgent, resolver, options),
    }),
    '@mraibo/dsh-shopfloor: /guardian/api/blind-accept',
  )
  ctx.effect(
    () => ctx.webServer.register({
      kind: 'exact',
      path: '/guardian/api/blind-accept-stop',
      auth: 'required',
      handler: createStopAcceptHandler(guardian, resolver, options),
    }),
    '@mraibo/dsh-shopfloor: /guardian/api/blind-accept-stop',
  )
}
