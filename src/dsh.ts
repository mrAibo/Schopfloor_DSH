/** Минимальные локальные типы сервисов DSH (пакеты @deepseek-ai/* в рантайм не импортируются). */
export interface SessionLike { id: string }
export interface AgentOptions {
  provider?: string
  model?: string
  reasoningEffort?: string
  maxTokens?: number
}
export interface AgentLike {
  session: SessionLike
  /** Agent-scoped context; used to query its live agent preset. */
  ctx?: unknown
}
export interface AgentsLike {
  /** Живой агент по id сессии; undefined, если сессия не загружена в память. */
  get(id: string): AgentLike | undefined
}
export interface AgentPresetsLike {
  /** Live preset of an agent, when its composition is bound to a preset. */
  composedPreset?(ctx: unknown): string | undefined
  /** Preset recorded for a session, including one no longer in the roster. */
  presetForSession?(session: SessionLike): string | null | undefined
}
/** One agent preset definition as exposed by DSH `agentPresets.definitions`. */
export interface AgentPresetDefinitionLike {
  id: string
  name?: string
  description?: string
  order?: number
  plugins: unknown[]
}
/** DSH 0.2.3+ agent-preset registry subset used for task tool policies. */
export interface AgentPresetsRegistryLike extends AgentPresetsLike {
  /** Live definitions keyed by preset id (runtime registry field). */
  definitions?: Map<string, { config?: AgentPresetDefinitionLike }>
  /** Register a dynamic preset; resolves after its activation settled. */
  register?(definition: AgentPresetDefinitionLike): Promise<() => Promise<void> | void>
}
export interface WorkspaceFileScopeLike { sessionId: string; workspaceRoot: string }
export interface WorkspaceFilesLike {
  /** Корень рабочей области: у живой сессии — sandbox root, у сохранённой — кэш/каталог из заголовка. */
  scopeOf(sessionId: string, signal?: AbortSignal): Promise<WorkspaceFileScopeLike | undefined>
}
export interface ToolExec { callId?: string; agent?: AgentLike; signal: AbortSignal }
/** Invocation passed to a `tools.guard` predicate (DSH `ToolExecution` subset). */
export interface ToolGuardExec { name: string; arguments?: unknown; agent?: AgentLike }
export interface ContentBlock { type: string; text?: string }
export interface SubagentResultLike { output: readonly ContentBlock[]; stopReason: string; diagnostic?: string }
export interface SubagentStartFields {
  prompt: ContentBlock[]
  parent: AgentLike
  cwd?: string
  agentPreset?: string
  agentOptions?: AgentOptions
  maxDepth?: number
}
export interface SubagentActivationLike {
  childId: string
  result: Promise<SubagentResultLike>
  /** DSH 0.2.3+: stops the child. The activation `signal` covers startup only. */
  dispose?(): Promise<void>
}
export interface SubagentsLike {
  /** DSH 0.2.3+: task, parent and options are flat activation fields. */
  startActivation(spec: {
    provider: string
    label: string
    signal: AbortSignal
    delivery: 'parent' | 'caller'
  } & SubagentStartFields): Promise<SubagentActivationLike>
  /** DSH <= 0.2.2: the same fields travel in a nested request object. */
  startActivation(spec: {
    provider: string
    label: string
    signal: AbortSignal
    delivery: 'parent' | 'caller'
    request: SubagentStartFields
  }): Promise<SubagentActivationLike>
  /** Present on the legacy service; used only to select the activation shape. */
  waitForChildren?(parent: AgentLike): Promise<boolean>
}
export interface UserQuestionsLike {
  ask(req: {
    questions: Array<{
      id: string; question: string; detail?: string
      options: Array<{ label: string }>
      intent?: { kind: 'approval'; approve: string; reject: string }
    }>
    agent?: AgentLike
    signal?: AbortSignal
  }): Promise<{ answers: Array<{ id: string; selected: string[]; custom?: string }> }>
}
export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: { schema: Record<string, unknown>; render(args: unknown, value: unknown): ContentBlock[] }
  execute(args: any, exec: ToolExec): Promise<unknown>
}
export type HttpHeaders = Record<string, string | string[] | undefined>
export interface HttpReq {
  url?: string
  method?: string
  headers?: HttpHeaders
  on?(event: 'data', listener: (chunk: Uint8Array | string) => void): unknown
  on?(event: 'end', listener: () => void): unknown
  on?(event: 'close' | 'aborted' | 'error', listener: () => void): unknown
  off?(event: 'data', listener: (chunk: Uint8Array | string) => void): unknown
  off?(event: 'end', listener: () => void): unknown
  off?(event: 'close' | 'aborted' | 'error', listener: () => void): unknown
}
export interface HttpRes {
  statusCode: number
  setHeader(name: string, value: string): void
  end(body?: string): void
  write?(chunk: string): boolean
  flushHeaders?(): void
  destroyed?: boolean
  writableEnded?: boolean
  writableFinished?: boolean
  on?(event: 'close' | 'finish' | 'error' | 'drain', listener: () => void): unknown
  off?(event: 'close' | 'finish' | 'error' | 'drain', listener: () => void): unknown
}
export interface PluginCtx {
  tools: {
    register(def: ToolDefinition): () => void
    /** Monotonic denial hook; returns a disposer. Present in DSH >= 0.2.2-rc.1. */
    guard?(guard: (exec: ToolGuardExec) => string | undefined): () => void
  }
  subagents: SubagentsLike
  workingDirectory: { get(session: SessionLike): string }
  /** `auth` is DSH route admission: the web server itself rejects unauthenticated requests. Present in DSH >= 0.2.3. */
  webServer: { register(route: { kind: 'exact' | 'prefix'; path: string; auth: 'required'; handler(req: HttpReq, res: HttpRes): void | Promise<void> }): () => void }
  effect(fn: () => (() => void) | void, label?: string): unknown
  provide(name: string, value: unknown): unknown
  get(name: string): unknown
  logger?: { info(message: string): void }
}
