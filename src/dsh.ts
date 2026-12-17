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
export interface WorkspaceFileScopeLike { sessionId: string; workspaceRoot: string }
export interface WorkspaceFilesLike {
  /** Корень рабочей области: у живой сессии — sandbox root, у сохранённой — кэш/каталог из заголовка. */
  scopeOf(sessionId: string, signal?: AbortSignal): Promise<WorkspaceFileScopeLike | undefined>
}
export interface ToolExec { callId?: string; agent?: AgentLike; signal: AbortSignal }
export interface ContentBlock { type: string; text?: string }
export interface SubagentResultLike { output: readonly ContentBlock[]; stopReason: string; diagnostic?: string }
export interface SubagentsLike {
  startActivation(spec: {
    provider: string
    label: string
    signal: AbortSignal
    delivery: 'parent' | 'caller'
    request: { prompt: ContentBlock[]; parent: AgentLike; cwd?: string; agentPreset?: string; agentOptions?: AgentOptions }
  }): Promise<{ childId: string; result: Promise<SubagentResultLike> }>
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
export interface HttpReq {
  url?: string
  method?: string
  on?(event: 'close' | 'aborted', listener: () => void): unknown
}
export interface HttpRes {
  statusCode: number
  setHeader(name: string, value: string): void
  end(body?: string): void
  write?(chunk: string): unknown
  flushHeaders?(): void
  on?(event: 'close', listener: () => void): unknown
}
export interface PluginCtx {
  tools: { register(def: ToolDefinition): () => void }
  subagents: SubagentsLike
  workingDirectory: { get(session: SessionLike): string }
  webServer: { register(route: { kind: 'exact' | 'prefix'; path: string; handler(req: HttpReq, res: HttpRes): void | Promise<void> }): () => void }
  effect(fn: () => (() => void) | void, label?: string): unknown
  provide(name: string, value: unknown): unknown
  get(name: string): unknown
  logger?: { info(message: string): void }
}
