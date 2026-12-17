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

- `src/index.ts` — вход плагина (`apply`); `src/tools.ts` — семь инструментов `guardian_*`.
- `src/config.ts` — разбор `config.models.task`/`models.auditor` в `agentOptions` субагентов.
- `src/store.ts` + `src/parser.ts` — состояние в `.dsh/guardian-state.json` и разбор нумерованного брифа; `src/service.ts` — `ctx.requirementGuardian`.
- `src/lock.ts` — межпроцессный lock состояния (`.dsh/guardian-state.lock`), `src/validation.ts` — схема состояния и лимиты полей.
- `src/orchestrator.ts` — задачи в субагентах и слепая приёмка; `src/gates.ts` — условия отмены и приёмки.
- `src/auditor.ts` — guard прав аудитора; preset `schopfloor-auditor` объявлен строкой `preset-schopfloor-auditor` в `cordis.patch.yml`.
- `client.js` — вкладка в `sidebar.right` (подписи en/zh/ru зашиты в файл); `src/http.ts` — HTTP-роуты для неё.
- `cordis.patch.yml` + `skills/schopfloor/` — подключение Skill `schopfloor` через `@deepseek-ai/dsh-skill-filesystem`.
- `awesome-dsh-plugin-entry.yml` — запись для каталога; `.github/workflows/ci.yml` — CI (Node 22 и 24).
- Пользовательские имена: npm-пакет `dsh-schopfloor`, вкладка `Schopfloor`, Skill `schopfloor`; технические `guardian_*`, файл `.dsh/guardian-state.json` и сервис `ctx.requirementGuardian` сохранены для совместимости.

## Подводные камни

- `lib/` — результат сборки, тесты гоняются по нему: перед `node --test` нужен `npm run build`.
- `client.js` не проходит через `tsc`: его синтаксис проверяет `npm run check:client` (`node --check`), и он же входит в `npm run check` и CI.
- `docs/` входит в npm-пакет (чтобы ссылка из README на `docs/install-check.md` работала в тарболе); состав пакета проверяется через `npm pack --dry-run`, в том числе в CI.
- Вживую проверены (headless DSH 0.2.2-rc.1, временный профиль, реальные модели): `guardian_init`, `guardian_blind_accept`, preset `schopfloor-auditor` и его guard — попытки аудитора вызвать `write`, `pwsh` и `guardian_update_requirement` отклонены; `guardian_add_task` запустил субагента с отдельной моделью (`models.task`), субагент создал файл и затем получил внешний 429 от провайдера. Вкладка проверена вживую в DSH Desktop 0.2.3-alpha.4: до переименования (как Guardian) — открытие из правой панели и SSE-обновления после `guardian_init` и `guardian_update_requirement`; после переименования `dsh-schopfloor` 0.1.0 установлен в desktop-профиль (после отключения несовместимого `dsh-mobile-plugin`), DSH Desktop перезапущен, вкладка **Schopfloor** открыта из правой панели и показывает пустое состояние. Диалог отмены, end-to-end вызов Skill, SSE после переименования и установка `.tgz` через CLI `dsh plugin add` проверены только юнит-тестами и моками.
- Guard аудитора срабатывает только для агента с пресетом `schopfloor-auditor` (живой `composedPreset`, затем записанный в сессии `presetForSession`); у остальных агентов инструменты не ограничиваются. Права задаёт guard, промпт — лишь дополнение.
- Модели субагентов задаются в конфиге плагина: `models.task` и `models.auditor` (`provider`, `model`, `reasoningEffort`, `maxTokens`) уходят в DSH как `agentOptions`; неизвестные роли/поля отклоняются при активации.
- Запись состояния идёт под файловым lock на проект; после захвата проверяется `revision` (CAS), конфликт даёт `REVISION_CONFLICT`. Просроченный lock перехватывается только через sidecar `.reclaim`, чтобы два ожидающих не удалили свежий lock друг друга. `guardian_resume` оставляет `running` только задачи этого процесса, остальные помечает `interrupted`.
- Вкладка слушает SSE `/guardian/api/events`; HTTP-роуты только для `GET`, своей аутентификации не добавляют и опираются на локальную границу `webServer` DSH.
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
