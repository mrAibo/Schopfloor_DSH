# Интерфейсы

## Правила проекта

- ESM (`"type": "module"`), Node ^22.19 || >=24, TypeScript strict, `tsc` → `lib/`.
- Никаких рантайм-импортов `@deepseek-ai/*` и React в хосте; сервисы DSH — только через `ctx` (`inject`). Локальные минимальные типы — в `src/dsh.ts`.
- Новые зависимости — только dev (`typescript`, `@types/node`). Тесты — `node:test` по `lib/`.
- Факты об API DSH — в `notes.md`; сомнение → читать исходники установленного DSH (пути там), не угадывать.

## Команды

- Установка: `npm install` (dev-зависимости: `typescript`, `@types/node`; ставит тикет 01).
- Сборка: `npm run build` (`tsc -p tsconfig.json` → `lib/`).
- Тесты: `npm test` (`node --test lib/**/*.test.js` — тесты лежат в `src/*.test.ts` и собираются вместе с кодом; в пакет `lib/*.test.js` не попадают через `files`/`.npmignore`).
- Один тестовый файл: `node --test lib/parser.test.js` после сборки.
- Проверка типов клиента не нужна: `client.js` — ручной JS.

Полная проверка: `npm run check`

(`check` = `npm run build && npm test`.)

## Не трогать

- `.autopilot/`, `AGENTS.md`, `CLAUDE.md` — их ведёт оркестратор.
- `brief.md` в корне — исходный бриф пользователя.
- Установленный DSH в `AppData/Roaming/npm` — только читать.
- Глобальные профили DSH пользователя (`~/.dsh/profiles/*`), кроме тестового профиля `guardian-test`.

## Границы, решённые в спецификации

### `src/types.ts` — модель состояния
```ts
export type RequirementStatus = 'open' | 'in-progress' | 'done' | 'cancelled'
export type TaskStatus = 'running' | 'done' | 'failed' | 'interrupted'
export interface Requirement { id: string /* R01 */; text: string; status: RequirementStatus; note?: string; updatedAt: string }
export interface Task { id: string /* T01 */; title: string; description: string; requirementIds: string[]; status: TaskStatus; childId?: string; summary?: string; error?: string; createdAt: string; updatedAt: string }
export interface AcceptanceReport { at: string; report: string; childId?: string }
export interface GuardianState { version: 1; revision: number; sourceText: string; requirements: Requirement[]; tasks: Task[]; acceptance?: AcceptanceReport; createdAt: string; updatedAt: string }
```

### `src/parser.ts` — чистая функция, без I/O
```ts
export function parseRequirements(text: string): string[]   // пункты дословно (trim), без маркеров нумерации; [] для пустого
export function formatId(prefix: 'R' | 'T', n: number): string // R01, T12, R100
```

### `src/store.ts` — файл состояния
```ts
export const STATE_RELATIVE_PATH = '.dsh/guardian-state.json'
export function findProjectRoot(cwd: string): string          // ближайший предок с .git, иначе cwd
export class StateStore {
  constructor(root: string)
  readonly path: string
  load(): Promise<GuardianState | undefined>                  // нет файла → undefined; битый JSON → throw Error с путём
  save(state: GuardianState): Promise<void>                    // атомарно; revision += 1, updatedAt
  archive(state: GuardianState): Promise<string>               // копия в .dsh/guardian-archive/, возвращает путь
}
```

### `src/service.ts` — `RequirementGuardian` (сервис `ctx.requirementGuardian`)
```ts
export class RequirementGuardian {
  // per project root: кэш состояния + StateStore
  init(root: string, text: string, opts?: { replace?: boolean }): Promise<GuardianState>   // replace → прежнее состояние в .dsh/guardian-archive/<YYYY-MM-DDTHH-mm-ss>.json
  addRequirements(root: string, text: string): Promise<Requirement[]>   // продолжает нумерацию, дописывает sourceText строкой «Added <дата>: …»
  status(root: string): Promise<GuardianState | undefined>
  resume(root: string): Promise<{ state: GuardianState; interrupted: Task[] } | undefined>
  setRequirementStatus(root: string, id: string, status: RequirementStatus, note?: string): Promise<Requirement>
  addTask(root: string, input: { title: string; description: string; requirementIds: string[] }): Promise<Task>
  updateTask(root: string, id: string, patch: Partial<Pick<Task, 'status' | 'childId' | 'summary' | 'error'>>): Promise<Task>
  setAcceptance(root: string, report: AcceptanceReport): Promise<void>
  lastRoot(): string | undefined                               // для виджета
  rootForSession(sessionId: string): string | undefined
  rememberSession(sessionId: string, root: string): void
}
```
Ошибки домена — `GuardianError(code, message)`; коды: `NO_MANIFEST`, `MANIFEST_EXISTS`, `EMPTY_TEXT`, `UNKNOWN_REQUIREMENT`, `UNKNOWN_TASK`, `STATE_CORRUPT`.

### `src/gates.ts` — шов для будущих гейтов
```ts
export type Gate = (state: GuardianState, action: GateAction) => string | undefined   // строка = причина отказа
export const gates: Gate[]   // MVP: проверка существования требований для addTask; отмена ≠ здесь (диалог в инструменте)
export function checkGates(state, action): void   // throw GuardianError при отказе
```

### `src/orchestrator.ts` — шов для волн
```ts
export interface TaskRunner { run(task: Task, prompt: string, exec: ToolExec): Promise<{ childId: string; result: Promise<RunResult> }> }
export function buildTaskPrompt(task: Task, requirements: Requirement[]): string
export function buildAuditPrompt(sourceText: string, projectRoot: string): string   // ТОЛЬКО исходный текст + путь
export function createSpawnRunner(subagents: SubagentsLike): TaskRunner             // provider 'spawn'
```

### `src/tools.ts` — семь инструментов
`registerTools(ctx, guardian, runner)`: `guardian_init {text, replace?}`, `guardian_add_requirement {text}`, `guardian_status {}`, `guardian_add_task {title, description, requirementIds[]}`, `guardian_update_requirement {id, status, note?}`, `guardian_blind_accept {}`, `guardian_resume {}`. Статусы требований меняет только `guardian_update_requirement` (и `addRequirements` создаёт `open`); завершение задачи и приёмка их не трогают. Корень проекта — `findProjectRoot(ctx.workingDirectory.get(exec.agent.session))`; `rememberSession` при каждом вызове.

### `src/http.ts` — API виджета
`GET /guardian/api/state?session=<id>` → `{ ok:true, value: { root, state | null } }` (корень по сессии, иначе `lastRoot()`).

### `src/index.ts` — плагин
`export const name`, `export const inject = { required: ['tools','subagents','workingDirectory','webServer'], optional: ['userQuestions'] }` (точную форму inject проверить по Cordis), `export function apply(ctx)`: создаёт сервис, `ctx.provide`/`ctx.set('requirementGuardian', …)`, регистрирует инструменты и маршрут. Skill подключает не код, а вторая строка `cordis.patch.yml` (`@deepseek-ai/dsh-skill-filesystem`, `bundledSkillDir: !!js` → `<пакет>/skills`, образец — `@tt-a1i/archify-dsh`, см. `notes.md`).

### `client.js` — вкладка
`__ModuleLoader__.load({ id: 'dsh-requirement-guardian', factory })`; регистрирует таб `id: 'dsh-requirement-guardian:panel'`, `kind: 'guardian'` и тело в слоте `sidebar.right.pane.tab`; опрос `/guardian/api/state` раз в 2 с, перерисовка при смене `revision`. Подписи — словарь en/zh/ru в `client.js` (или `locale/*.json`, по образцу DSH), язык — из локали DSH. Иконка пакета — `icon.svg` в корне.

### Тестовые швы
- `parseRequirements`, `formatId` — чистые.
- `StateStore` — на временном каталоге.
- `RequirementGuardian` + фальшивый `TaskRunner` — без DSH.

## Что построили тикеты

(заполняется по ходу)

## Что построил таск 01 (дополнения к границам)
- `TaskRunner` имеет второй метод `audit(prompt, exec): Promise<RunHandle>`; `RunResult = {ok, text, error?}`, `RunHandle = {childId, result}`.
- orchestrator.ts: `launchTask(guardian, runner, root, input, exec)`, `runBlindAcceptance(guardian, runner, root, exec)`.
- tools.ts: `decideRequirementStatus(guardian, root, args, ask|undefined, exec)`, `formatStatus(state)`. http.ts: `createStateHandler(guardian)`.
- `inject = ['tools','subagents','workingDirectory','webServer']`; `userQuestions` берётся через `ctx.get` в момент отмены требования.

## Что построил таск 02
- Вкладка правой панели: id `dsh-requirement-guardian:panel`, kind `guardian`, слот `sidebar.right.pane.tab`; опрос GET /guardian/api/state раз в 2 с, перерисовка при смене revision. Подписи en/zh/ru — в client.js, locale/*.json — только meta.
- cordis.patch.yml, вторая строка: `@deepseek-ai/dsh-skill-filesystem` (providerName dsh-requirement-guardian, includeDefaultRoots true, bundledSkillDir через `!!js`).

## Что изменил ремонт F1
- `updateTask(root, id, patch, expect?: Partial<Pick<Task,'childId'|'createdAt'>>): Promise<Task>` — при несовпадении childId/createdAt бросает GuardianError('UNKNOWN_TASK') (поздний результат отбрасывается).
