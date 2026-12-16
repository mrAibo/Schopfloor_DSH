# 01 — Ядро плагина: состояние, парсер, семь инструментов, субагенты

**Требования:** R01, R02, R03, R04, R05, R06, R07, R08, R09, R10, R11, R12, R13, R14, R15, R19, R20, R22, R23, R24, R25, R26, R29, R31, R40, R41, R42, R45, G02, G05, G06, G07, G10
**Зависит от:** —
**Зона:** `src/` · `package.json` · `package-lock.json` · `tsconfig.json` · `cordis.patch.yml` · `.npmignore`
**Волна:** 1
**Ревью:** да — фундамент
**Модель:** обычная
**Класс:** обычный
**Риск:** обычный
**Причина класса:** новый Cordis-плагин по известному API DSH: состояние в JSON, парсер, инструменты, запуск субагентов

## Что должно заработать

Пакет `dsh-requirement-guardian` собирается из TypeScript в `lib/` и как бандл DSH отдаёт хост-плагин `apply(ctx)`.
Сервис `ctx.requirementGuardian` хранит манифест в `.dsh/guardian-state.json` корня проекта сессии.
Модели доступны `guardian_init`, `guardian_status`, `guardian_add_task`, `guardian_update_requirement`, `guardian_blind_accept`, `guardian_resume` и `guardian_add_requirement` (дописывает требования, ничего не сбрасывая).
`guardian_init` с `replace` архивирует прежний манифест в `.dsh/guardian-archive/`. Статусы требований меняет только `guardian_update_requirement`: завершение задачи и отчёт приёмки их не трогают.
Задачи и приёмка идут в отдельных субагентах через `ctx.subagents.startActivation` с провайдером `spawn`; отмена требования — только после «да» пользователя в диалоге `ctx.userQuestions`.
HTTP-маршрут `/guardian/api/state` отдаёт состояние для виджета (тикет 02).

Все формы, имена и коды ошибок — `interfaces.md`, раздел «Границы, решённые в спецификации». Факты об API DSH и пути к исходникам установленного DSH — `notes.md`; при сомнении читай исходники (особенно официальный навык cordis-plugin-development, `dsh-tool-todo`, `dsh-tool-subagent`, `dsh-tool-ask-user`, `dsh-better-sidebar`), не угадывай.

## Из брифа, дословно

> «Сервис `ctx.requirementGuardian`: хранит манифест требований и статусы в JSON-файле (`.dsh/guardian-state.json` в корне проекта).»
> «`guardian_init` — принимает текст требований, создаёт нумерованный манифест.»
> «Убедись, что `guardian_init` корректно парсит нумерованный список (или создаёт его из произвольного текста).»
> «`guardian_status` — возвращает текущее состояние (требования, статусы, активные задачи).»
> «`guardian_add_task` — создаёт задачу, привязанную к одному или нескольким `requirementIds`, и запускает субагента через `ctx.subagents.spawn`.»
> «`guardian_update_requirement` — меняет статус требования (только пользователь может «отменить»).»
> «`guardian_blind_accept` — запускает финального субагента, который получает **только исходный текст требований** и путь к проекту, и возвращает список несоответствий.»
> «`guardian_resume` — загружает состояние из файла (для возобновления после сбоя).»
> «Субагенты: используй `ctx.subagents.spawn` (режим in-process). Не пиши свой механизм исполнения.»
> «Параллельные волны и сложные гейты можно добавить позже (но заложи архитектуру, чтобы их было легко добавить).»
> «DSH >= 0.2.1-rc.5 (указывай `engines.dsh` в `package.json`).» · «Node.js ^22.19 || >=24.»
> «если пишешь на TypeScript, настрой сборку в JavaScript (например, `tsc` или `esbuild`) и включи собранные файлы в `files` в `package.json`. Пользователи без компилятора должны иметь возможность установить пакет.»
> «В `package.json` обязательно заполни поля: `name`, `version`, `description`, `repository` (ссылка на GitHub-репозиторий), `license`, `author`, `main`/`exports` (указывают на собранный JS), `files` (включает собранные файлы, `cordis.patch.yml`, `README.md`), `engines.dsh`, `dsh.bundle.patch`.»
> «минимальный unit-тест для парсера требований»
> Дополнение: «Добавить `dsh-plugin` в `keywords` в `package.json`, чтобы пакет находился в поиске npm.» — «Да, внести»
> Дополнение: «Добавить седьмой инструмент `guardian_add_requirement`: дописывает пункт с новым номером, ничего не сбрасывая.» — «Ок, всё»
> Дополнение: «Требования отмечает выполненными модель через `guardian_update_requirement`; завершённая задача и отчёт слепой приёмки статусы требований сами не меняют.» — «Ок, всё»
> Дополнение: «При `guardian_init` с `replace` прежний манифест сохраняется в `.dsh/guardian-archive/<дата>.json`.» — «Ок, всё»
> Дополнение: «Отмена требования — только через диалог подтверждения DSH; без «да» пользователя статус не меняется.» — «Ок, всё»

## Разделы спецификации

Истории 1–11 (включая 6.1, 6.2), 13, 16; «Решения по реализации» (все пункты, кроме клиента); `interfaces.md` целиком.

## Критерии приёмки

- [ ] `npm install` и `npm run check` (сборка + тесты) проходят; `lib/index.js` экспортирует `apply` и `inject`; в `lib/` нет рантайм-импортов `@deepseek-ai/*`.
- [ ] `package.json`: `name` `dsh-requirement-guardian`, `version` `0.1.0`, `description`, `repository` → `https://github.com/mrAibo/Schopfloor_DSH`, `license` `MIT`, `author` `Aleksej Voronin`, `type` `module`, `main`/`exports` → `lib/index.js` (и `./client` → `client.js`), `files` (собранный `lib` без тестов, `client.js`, `icon.svg`, `cordis.patch.yml`, `skills`, `README.md`, `CHANGELOG.md`, `LICENSE`), `engines.dsh` `>=0.2.1-rc.5`, `engines.node` `^22.19 || >=24`, `dsh.bundle.patch` `./cordis.patch.yml`, `dsh.client` (platform web, inject слоты и правая панель), скрипты `build`, `test`, `check`, `prepublishOnly` (сборка), `keywords` с `dsh-plugin`.
- [ ] `cordis.patch.yml` в корне: строка `insert` с `name: 'dsh-requirement-guardian'` (строку Skill добавит тикет 02).
- [ ] Юнит-тесты парсера: `1.` / `1)` / `- ` / `* ` списки, многострочный пункт, произвольный абзац (по предложению/строке), пустой текст → `[]`; `formatId`.
- [ ] Тесты `StateStore`: нет файла → `undefined`; сохранение атомарно и растит `revision`; битый JSON → ошибка с путём, файл не перезаписан.
- [ ] Тесты сервиса с фальшивым `TaskRunner`: init (+ отказ без `replace`, пустой текст), addTask с неизвестным ID → отказ без задачи, addTask → требования `in-progress`, завершение раннера → задача `done`/`failed`, resume помечает `running` как `interrupted`.
- [ ] Промпт аудитора (`buildAuditPrompt`) содержит исходный текст и путь проекта и не содержит ID требований, статусов и задач — тест.
- [ ] `guardian_update_requirement` со статусом `cancelled` вызывает `ctx.userQuestions.ask` с намерением `approval` и меняет статус только при выборе «да»; без сервиса вопросов — отказ (тест на функции решения с фальшивым ask).
- [ ] `addRequirements`: продолжает нумерацию (R12 → R13), новые требования `open`, старые статусы и задачи не тронуты, `sourceText` дополнен; без манифеста и с пустым текстом — отказ (тесты).
- [ ] `init` с `replace: true` кладёт прежнее состояние целиком в `.dsh/guardian-archive/` (тест).
- [ ] Завершение задачи (`done`/`failed`) и сохранение отчёта приёмки не меняют статусы требований (тест).
- [ ] Все семь инструментов регистрируются в `ctx.tools` (проверка на фальшивом `ctx`: имена и параметры), `ctx.requirementGuardian` доступен другим плагинам.
