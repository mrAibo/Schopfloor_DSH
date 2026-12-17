<!-- autopilot:start -->
# dsh-schopfloor

Плагин DeepSeek Harness (Cordis): манифест требований, задачи в изолированных субагентах, «слепая приёмка» и компактный виджет в боковой панели.

## Команды

```
npm ci
npm run check                                   # tsc в lib/ + проверка синтаксиса client.js + node --test
npm run check:client                            # только синтаксис client.js (node --check)
node --test lib/store.test.js                   # один файл — после npm run build
npm pack --dry-run                              # состав пакета (включая docs/)
dsh plugin --profile <имя> add <файл.tgz>       # установка в профиль DSH
dsh --profile <имя> --dump-config               # слой плагина виден в конфиге
```

## Где что

- `src/index.ts` — вход плагина (`apply`); `src/tools.ts` — восемь инструментов `guardian_*`, включая батч `guardian_add_tasks` (пул до `limits.maxConcurrentTasks`, по умолчанию 4) с `launchTasks` в `src/orchestrator.ts`.
- `src/config.ts` — разбор `config.models.task`/`models.auditor` (`agentOptions`, `fallbacks`, `effortLadder`) в кандидатов субагентов (`expandRoleCandidates`), строго валидируемого `http.trustedHosts` (authority `host[:port]` для allowlist HTTP-запросов) и `limits` (`maxTaskDepth`, `maxConcurrentTasks`, `taskAgentPreset`, `taskTools` через `parseTaskToolPolicy`).
- `src/store.ts` + `src/parser.ts` — состояние в `.dsh/guardian-state.json` и разбор нумерованного брифа; `src/service.ts` — `ctx.requirementGuardian`.
- `src/lock.ts` — межпроцессный lock состояния (`.dsh/guardian-state.lock`: token, монотонный fence в `.dsh/guardian-state.lock.fence`, takeover-ticket `.reclaim`), `src/validation.ts` — схема состояния и лимиты полей.
- `src/orchestrator.ts` — задачи в субагентах и слепая приёмка, передача `maxDepth`/`agentPreset`/`agentOptions` в активацию, сборка и кэширование динамического preset задачи с `limits.taskTools` (клонирует базовый preset из `agentPresets` и добавляет guard-строку), отслеживание активных task-детей (`createActiveTaskChildren`) и guard-предикат `checkTaskTool`; `src/task-guard.ts` — экспортируемый плагин `dsh-schopfloor/task-tool-guard` для динамического preset; `src/gates.ts` — условия отмены и приёмки.
- `src/auditor.ts` — guard прав аудитора; preset `schopfloor-auditor` объявлен строкой `preset-schopfloor-auditor` в `cordis.patch.yml`.
- `client.js` — вкладка в `sidebar.right` (подписи en/zh/ru зашиты в файл); `src/http.ts` — HTTP-роуты для неё.
- `cordis.patch.yml` + `skills/schopfloor/` — подключение Skill `schopfloor` через `@deepseek-ai/dsh-skill-filesystem`.
- `awesome-dsh-plugin-entry.yml` — запись для каталога; `.github/workflows/ci.yml` — CI (Node 22 и 24).
- Пользовательские имена: npm-пакет `dsh-schopfloor`, вкладка `Schopfloor`, Skill `schopfloor`; технические `guardian_*`, файл `.dsh/guardian-state.json` и сервис `ctx.requirementGuardian` сохранены для совместимости.

## Подводные камни

- `lib/` — результат сборки, тесты гоняются по нему: перед `node --test` нужен `npm run build`.
- Отложенный кандидат (R10): bounded DAG для зависимостей задач (`blockedBy`/dependencies) сейчас НЕ реализован — задачи независимы, поля зависимостей, валидатора графа и тестов зависимостей нет. Идеи из `domain/dag.js` в dsh-swarm-orchestrator реализовывать самостоятельно, без копирования AGPL-кода и тестов. Если зависимости появятся: (1) до запуска задач валидировать граф с жёсткими лимитами — число задач и рёбер, длина и формат id, запрет дублей id и неизвестных ссылок; (2) итеративно находить циклы и отклонять циклический граф; (3) не запускать задачу до завершения всех её blockers. Пока кандидат отложен, реализацию, конфиг и тесты под него не добавлять.
- `client.js` не проходит через `tsc`: его синтаксис проверяет `npm run check:client` (`node --check`), и он же входит в `npm run check` и CI.
- `docs/` входит в npm-пакет (чтобы ссылка из README на `docs/install-check.md` работала в тарболе); состав пакета проверяется через `npm pack --dry-run`, в том числе в CI.
- Вживую проверены (headless DSH 0.2.2-rc.1, временный профиль, реальные модели): `guardian_init`, `guardian_blind_accept`, preset `schopfloor-auditor` и его guard — попытки аудитора вызвать `write`, `pwsh` и `guardian_update_requirement` отклонены; `guardian_add_task` запустил субагента с отдельной моделью (`models.task`), субагент создал файл и затем получил внешний 429 от провайдера. Вкладка проверена вживую в DSH Desktop 0.2.3-alpha.4: до переименования (как Guardian) — открытие из правой панели и SSE-обновления после `guardian_init` и `guardian_update_requirement`; после переименования `dsh-schopfloor` 0.1.0 установлен в desktop-профиль (после отключения несовместимого `dsh-mobile-plugin`), DSH Desktop перезапущен, вкладка **Schopfloor** открыта из правой панели и показывает пустое состояние. Диалог отмены, end-to-end вызов Skill, SSE после переименования и установка `.tgz` через CLI `dsh plugin add` проверены только юнит-тестами и моками.
- Независимые задачи запускаются параллельно только через `guardian_add_tasks` (одиночный `guardian_add_task` стартует одну задачу); батч ждёт завершения всех задач и пишет результаты в порядке входа, конкурентность ограничена `limits.maxConcurrentTasks` (1..4, default 4, только уменьшение). Задачи с пересекающимися файлами или зависимостями батчить нельзя — они делят один workspace; порядок зависимостей (DAG, R10) не поддерживается. Вкладка остаётся read-only, но показывает компактный/подробный режимы, раскрываемые цитаты, иконки+текст статусов, активные задачи с таймером и две колонки слепой приёмки (evidence + вердикт); кнопки Add requirement/Confirm done/Blind не реализованы, потому что HTTP только GET, а статусы меняет только `guardian_update_requirement`.
- Guard аудитора срабатывает только для агента с пресетом `schopfloor-auditor` (живой `composedPreset`, затем записанный в сессии `presetForSession`); у остальных агентов инструменты не ограничиваются. Права задаёт guard, промпт — лишь дополнение.
- Модели субагентов задаются в конфиге плагина: `models.task` и `models.auditor` (`provider`, `model`, `reasoningEffort`, `maxTokens`), плюс упорядоченные `fallbacks` (непустой массив непустых объектов только с полями маршрута; опущенные поля наследуются от primary) и `effortLadder` (непустой массив непустых уникальных строк от высокой ступени к низкой). Неизвестные роли/поля, неверные типы, пустые строки/массивы и дубли лестницы отклоняются при активации с `CONFIG_INVALID` и точным путём (`models.<role>.fallbacks[i].<field>`). В DSH уходит только `agentOptions` текущего кандидата, без `fallbacks`/`effortLadder`. Порядок кандидатов: primary, затем fallbacks; на каждом маршруте base = его `reasoningEffort` (у fallback свой, иначе primary), затем только ступени лестницы ниже (если base нет — сама лестница; если base не найден в лестнице — `[base, ...лестница]`); выше base не подниматься. Перебор строго последовательный: один субагент за раз, следующий кандидат только после отклонённой активации. Ошибки активации классифицируются `classifySubagentError`: `quota` (429/rate limit/too many requests/quota) и `transient` (5xx/timeout/ETIMEDOUT/ECONNRESET/overloaded) — следующий кандидат; `effort` (неподдерживаемый `reasoningEffort`, в т.ч. 400 с упоминанием effort/reasoning) и `model-unavailable` (`model_not_found`, неизвестная/недоступная модель) — следующая ступень/кандидат; `permanent` (401/403, невалидный 400), `unknown` и `cancelled` (aborted signal/`AbortError`/отмена) — без повтора, сразу ошибка. Исчерпание кандидатов даёт `SubagentLaunchError` со списком всех попыток (маршрут/ступень и классификация). Ошибки во время выполнения (после успешной активации: `result.ok === false` или reject `result`) классифицируются и сохраняются, но никогда не перезапускаются из-за возможных побочных эффектов. Фактический маршрут (`provider`/`model`/`reasoningEffort`/`maxTokens`) и причина fallback пишутся в `task.summary` (успех) или `task.error` (провал), а без настроенного маршрута/fallback формат summary/error прежний; в лог идут только маршрут/классификация/причина без тел ошибок, ключей и заголовков (очевидные секреты в тексте ошибок редактируются).
- `src/config.ts` валидирует конфиг строго: неизвестные поля верхнего уровня/`models`/`http` и неверные типы дают `ConfigError` с кодом `CONFIG_INVALID` и путём настройки. Экспортированы переиспользуемые помощники `assertStrictObject`/`assertStrictKeys`, `parseAllowedPolicy` (только сужение базового allowed), `parseDeniedPolicy` (только расширение базового denied) и `parseMonotonicLimit` (целое в `[min, safeDefault]`); попытка ослабить политику даёт `ConfigError` с кодом `CONFIG_POLICY_WEAKENING`. Базовые defaults передаются параметром (для R07–R09), пустой конфиг сохраняет прежнее поведение.
- Лимиты субагентов задач (R08): `limits.maxTaskDepth` (целое, по умолчанию 1; допустимо только 1 — `0` даёт `CONFIG_INVALID`, `>1` — `CONFIG_POLICY_WEAKENING`) передаётся как `maxDepth` только на flat-пути DSH 0.2.3+ и только для задач; в legacy nested-запросе (DSH <=0.2.2) `maxDepth` не передаётся, потому что в подтверждённом legacy-запросе такого поля нет, и ограничение глубины там не действует. `limits.taskAgentPreset` — непустая строка после trim, передаётся как `agentPreset` только задачам; `schopfloor-auditor` запрещён (`CONFIG_INVALID`). Аудитор всегда запускается с `AUDITOR_PRESET='schopfloor-auditor'`, его preset/guard не изменены. `limits.taskTools` — строгий объект `{ allow?: string[], deny?: string[] }`: имена инструментов `[A-Za-z0-9._:-]+` после trim, без пустых и дублей; неизвестные поля, неверные типы и пустые значения — `CONFIG_INVALID`. Политика монотонна (`parseTaskToolPolicy(raw, base, path)`: `allow` только сужает base.allow, `deny` только расширяет base.deny; ослабление — `CONFIG_POLICY_WEAKENING`; базовый дефолт — allow отсутствует (все инструменты), deny пуст; база не мутируется). В DSH 0.2.3-alpha.4 в `startActivation` нет поля `toolFilter` — это ограничение DSH, поле не имитируется. При заданном `limits.taskTools` политика передаётся через подтверждённый параметр `agentPreset`: `src/orchestrator.ts` берёт базовый preset из `limits.taskAgentPreset` либо из живого `agentPresets.composedPreset(ctx)` родителя, читает его `definition.config.plugins` из `agentPresets.definitions`, клонирует список без мутации исходного (убирая прежнюю строку с тем же id) и добавляет строку `{ id: 'schopfloor-task-tool-guard', name: 'dsh-schopfloor/task-tool-guard', config: { allow?, deny? } }`; id динамического preset детерминирован (`schopfloor-task-<sha256(basePresetId + canonical policy).slice(0,16)>`), регистрируется один раз на раннер через `agentPresets.register` и переиспользуется (кэш в раннере или `definitions.has(id)`). Плагин `src/task-guard.ts` (`package.json` export `./task-tool-guard`) регистрирует внутри dynamic preset реальный `tools.guard`; если `tools.guard` недоступен, активация guard падает fail-closed. `src/index.ts` сохраняет корневой `tools.guard` (`checkTaskTool`) как defense-in-depth: он ограничивает только активных task-детей (childId = `exec.agent.session.id`, добавляется после успешной активации и снимается в `finally` после завершения результата; провалившиеся кандидаты не регистрируются) по allow/deny; родитель, прочие агенты и аудитор не затрагиваются. Без `limits.taskTools` динамический preset и guard не создаются, поведение прежнее. Если `taskTools` задан, но недоступны `agentPresets`/`composedPreset`/базовый preset/`definition.plugins`/`register` или регистрация упала, запуск задачи завершается понятной ошибкой fail-closed до `startActivation` и задача не работает без политики. Legacy DSH без `agentPresets` с `limits.taskTools` не работает (fail-closed). Если `tools.guard` недоступен при заданном `taskTools`, активация плагина тоже падает (fail-closed). Пустой/отсутствующий `limits` сохраняет прежний результат разбора конфига (кроме дефолтного `maxDepth=1`, применяемого раннером).
- Запись состояния идёт под файловым lock на проект; после захвата проверяется `revision` (CAS), конфликт даёт `REVISION_CONFLICT`. Lock хранит уникальный token, монотонный fence >= 1 (счётчик в `.dsh/guardian-state.lock.fence`) и pid; по возрасту mtime или PID он никогда не считается протухшим и не перехватывается автоматически. Чужой well-formed lock можно взять только явным takeover (опция `takeover: true` у `withProjectLock`, по умолчанию выключена): O_EXCL-тикет `.dsh/guardian-state.lock.reclaim` с fence = старый fence + 1, CAS token/fence до и после атомарного rename, поэтому при гонке побеждает один, а fence растёт на единицу. Активный, истёкший или нечитаемый ticket не даёт владения и даёт понятную ошибку; release удаляет lock только при совпадении token владельца, чужой lock не трогает. Непарсящийся JSON или legacy lock без token/fence не удаляется и не перехватывается — ошибка с инструкцией ручного восстановления. Путь lock проверяется на `..` и NUL до mkdir/open; ошибки записи/rename на Windows (`EPERM`/`EBUSY`/`EACCES`/`ETXTBSY`) — fail-closed (`STATE_LOCK_IO`) без полусозданного lock и временных файлов. `guardian_resume` оставляет `running` только задачи этого процесса, остальные помечает `interrupted`.
- R09: у `Task` и `AcceptanceReport` опциональный журнал попыток `attempts` (роль `task`/`auditor`, фактические `provider`/`model`/`reasoningEffort`/`maxTokens`, ISO `at`, классификация R07 либо `ok`/`cancelled`, `fallback`, опциональные `slot` и краткая причина fallback). Записи пишутся при старте/успехе/провале/исчерпании кандидатов задач и при успешной/провальной слепой приёмке (если отчёт сохраняется), включая runtime-провал с классификацией; кандидат после primary помечается `fallback: true`. При отсутствии маршрута пишется минимальная запись (роль, время, `fallback: false`, классификация/`ok`, без provider/model). Журнал системный: `guardian_add_task`, `guardian_update_requirement`, прочие `guardian_*` инструменты и пользовательский patch `updateTask` не могут его задавать/менять; внутренний `updateTask`/`failTaskStart`/`setAcceptance` принимают его отдельным системным аргументом. Секреты редактируются `redactSecrets` во всех строках, попадающих в журнал/лог/ошибку/статус; сырые тела ошибок не сохраняются. Старые манифесты без `attempts` загружаются и сохраняются без добавления поля. Бюджет — строгий опциональный верхнеуровневый блок `budget: { mode?: 'advisory'; maxRequests?: integer 1..1000000; maxTokens?: integer 1..1000000000 }`; `mode: 'hard'` и неизвестные режимы отклоняются при активации с `CONFIG_INVALID` по пути `budget.mode`, а не имитируются; лимиты только advisory и никогда не блокируют запуск/приёмку. Точного учёта токенов DSH не даёт — в статусе `tokens: unknown`, счётчик запросов — число записанных попыток. `guardian_status` показывает прежнюю сводку плюс санитизированный журнал и advisory-бюджет, статусы требований не меняет (только `guardian_update_requirement`).
- Вкладка слушает SSE `/guardian/api/events`; HTTP-роуты только для `GET`, своей аутентификации не добавляют и опираются на локальную границу `webServer` DSH. При этом оба роута (`/guardian/api/state` и `/guardian/api/events`) проверяют доверие запроса до чтения состояния и SSE: `Host` обязателен и валиден, hostname только loopback (`localhost`, 127.0.0.0/8, `[::1]`) либо из `http.trustedHosts`; `Sec-Fetch-Site: cross-site` и несовпадающий с `Host` `Origin` (authority с портом) дают 403. Проверка встроена в сами обработчики. SSE ограничен 8 одновременными соединениями на сессию по умолчанию; `http.maxConnectionsPerSession` (целое 1..8, только уменьшение, по умолчанию 8) прокидывается из `src/index.ts` в `registerHttp`; превышение — 429 `too-many-connections`; снимает подписку и таймеры на `close`/`aborted`/`error`, проверяет `destroyed`/`writableEnded` и при `res.write === false` ждёт `drain`, храня только последний отложенный кадр; heartbeat 15с сохранён.
- Вкладка привязана к текущей сессии DSH (`sessionId` из standard-пропа слота). Корень проекта по id сессии определяется через DSH: для живого агента — `agents.get(id)` → `workingDirectory.get(agent.session)`, для сохранённой — `workspaceFiles.scopeOf(id)`. Если сервисы DSH недоступны, используется карта, выученная вызовами `guardian_*`; явная сессия без проекта показывает «No manifest yet», а не чужой проект.
- В Windows-песочнице DSH `npm run check` может падать на `spawn EPERM` в `node --test` — это ограничение песочницы, а не кода; там запускайте собранные тесты напрямую: `node lib/<name>.test.js`.
- `guardian_init` с `replace` архивирует старый манифест в `.dsh/guardian-archive/`; номера задач после него идут с T01, поздний результат старого субагента отбрасывается по childId.
- Статусы требований ставит только модель (`guardian_update_requirement`); задача и слепая приёмка их не меняют. Отмена требует диалога через `userQuestions`.
- Аудитор запускается с `agentPreset: 'schopfloor-auditor'` (только `audit`, не задачи). Права задаёт guard `dsh-schopfloor/auditor`: только `read`/`glob`/`grep`, пути внутри корня проекта, `.dsh/` и `~`-пути запрещены, при неопределённом корне запрещено всё. Промпт — только дополнительная инструкция. Нужен DSH >= 0.2.2-rc.1.
- Промпт аудитора не должен содержать слов «task/status» — это проверяет тест.
- `.claude/` и `brief.md` в корне — не часть пакета.

## Окружение

Переменных окружения плагин не читает.

## Как здесь работает Autopilot

Сборка ведётся навыком `/shopfloor`. Требования, спецификация и таски — в `.autopilot/`.
Прогресс — `.autopilot/dashboard.html`. Требование из `manifest.md` может снять
только пользователь. Прерванную сборку продолжает «продолжи автопилот».

### Правка без автопилота

Мелкий баг или доводка после сборки — обычная сессия, без прогона.

Сначала прочитай:
1. `.autopilot/PROGRESS.md` — что не доделано, известные баги, о чём договорились с пользователем.
2. Что правили после последней сборки — первая строка таблицы в «История git».
3. Только если правка их касается: почему сделано так — `docs/adr/`; что значат слова — `CONTEXT.md`;
   что именно просили — `manifest.md` в папке сборки (указана в начале `PROGRESS.md`).

После правки:
- коммит — по правилам из «История git»;
- строка в «Правки без автопилота» в `PROGRESS.md`: дата — что — почему;
- починенный пункт из «Не доделано» или «Известные баги» — удали;
- договорились с пользователем о том, что следующая сборка не должна пересматривать, —
  строка в «Договорились», его словами.

### История git

Целиком не читай — бери срез под вопрос:

| Вопрос | Команда |
|---|---|
| что правили после последней сборки | `git log --oneline "$(git log -1 --format=%h --grep='^Autopilot: сборка сдана')"..HEAD -- . ':(exclude).autopilot'` |
| всё, что делали ради требования | `git log --oneline --grep="R02"` |
| история файла | `git log --oneline -10 -- <файл>` |
| когда появился или исчез код | `git log --oneline -S "<фрагмент>"` |
| почему строка такая | `git blame -L <с>,<по> <файл>`, затем `git show <sha>` |
| что внутри коммита | `git show --stat <sha>` |

Срез длиннее ~30 коммитов — отдай его субагенту и возьми выжимку в десять строк.

Коммит: заголовок — что (`fix: даты в одном формате`), тело — почему, трейлер
`--trailer "Requirements: R02"`, если правка касается требования из `manifest.md`.
Заголовок `Autopilot: сборка сдана` пишет только автопилот — по нему находят последнюю сборку.
<!-- autopilot:end -->
