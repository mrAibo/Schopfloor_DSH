# Манифест требований

Источник: `2026-12-16-brief.md`. Требование снимает только пользователь своими словами.

| ID | Из брифа (дословно) | Статус | Основание | Где |
|---|---|---|---|---|
| R01 | разработать и подготовить к публикации плагин dsh-requirement-guardian для DeepSeek Harness (https://github.com/mrAibo/Schopfloor_DSH) | in-ticket | | spec §1 → T01 |
| R02 | DSH >= 0.2.1-rc.5 (указывай `engines.dsh` в `package.json`). | in-ticket | | spec §2 → T01 |
| R03 | Node.js ^22.19 \|\| >=24. | in-ticket | | spec §2 → T01 |
| R04 | TypeScript (или JavaScript с JSDoc, если проще для MVP). | in-ticket | | spec §3 → T01 |
| R05 | Плагин Cordis: экспорт `apply(ctx)` или класс-сервис. | in-ticket | | spec §3 → T01 |
| R06 | если пишешь на TypeScript, настрой сборку в JavaScript (например, `tsc` или `esbuild`) и включи собранные файлы в `files` в `package.json`. Пользователи без компилятора должны иметь возможность установить пакет. | in-ticket | | spec §3 → T01 |
| R07 | Сервис `ctx.requirementGuardian`: хранит манифест требований и статусы в JSON-файле (`.dsh/guardian-state.json` в корне проекта). | in-ticket | | spec §5 → T01 |
| R08 | `guardian_init` — принимает текст требований, создаёт нумерованный манифест. | in-ticket | | spec §6 → T01 |
| R09 | Убедись, что `guardian_init` корректно парсит нумерованный список (или создаёт его из произвольного текста). | in-ticket | | spec §6 → T01 |
| R10 | `guardian_status` — возвращает текущее состояние (требования, статусы, активные задачи). | in-ticket | | spec §7 → T01 |
| R11 | `guardian_add_task` — создаёт задачу, привязанную к одному или нескольким `requirementIds`, и запускает субагента через `ctx.subagents.spawn`. | in-ticket | факт DSH: `ctx.subagents.spawn` нет — `ctx.subagents.startActivation({provider:"spawn"})` | spec §8 → T01 |
| R12 | `guardian_update_requirement` — меняет статус требования (только пользователь может «отменить»). | in-ticket | см. G02 | spec §9 → T01 |
| R13 | `guardian_blind_accept` — запускает финального субагента, который получает **только исходный текст требований** и путь к проекту, и возвращает список несоответствий. | in-ticket | | spec §10 → T01 |
| R14 | `guardian_resume` — загружает состояние из файла (для возобновления после сбоя). | in-ticket | | spec §11 → T01 |
| R15 | Субагенты: используй `ctx.subagents.spawn` (режим in-process). Не пиши свой механизм исполнения. | in-ticket | факт DSH: in-process провайдер `dsh-subagent-spawn-in-process`, вызов через `startActivation` | spec §8 → T01 |
| R16 | UI: компактный виджет в боковой панели DSH (слот `sidebar.panellist` или аналогичный). | in-ticket | решено: вкладка правой боковой панели `sidebar.right` (раунд 1, вопрос 1); `sidebar.panellist` — лишь иконка-лаунчер | spec §12 → T02 |
| R17 | Показывает: список требований с цветовыми индикаторами статуса, активные задачи, прогресс-бар. | in-ticket | | spec §12 → T02 |
| R18 | Обновляется при изменении состояния. | in-ticket | | spec §12 → T02 |
| R19 | Не переусложняй. Цель MVP — **работающий плагин**, а не полный аналог Schopfloor | in-ticket | | spec §1 → T01 |
| R20 | Параллельные волны и сложные гейты можно добавить позже (но заложи архитектуру, чтобы их было легко добавить). | in-ticket | | spec §13 → T01 |
| R21 | Используй существующие плагины как референс: `dsh-orchestrate` (паттерны оркестрации), `dsh-sidebar-suite` (UI), `881047/dsh-Schopfloor` (подход к Skill). | in-ticket | | spec §14 → T03 |
| R22 | `package.json` (с полем `dsh.bundle.patch`), `cordis.patch.yml`, `src/index.ts`. | in-ticket | | spec §3 → T01 |
| R23 | `guardian_add_task` создаёт задачу и запускает субагента через `ctx.subagents.spawn` с промптом, содержащим описание задачи и релевантные требования. | in-ticket | факт DSH: см. R11 | spec §8 → T01 |
| R24 | `guardian_blind_accept` формирует промпт для субагента-аудитора. | in-ticket | | spec §10 → T01 |
| R25 | `guardian_resume` читает файл состояния и восстанавливает контекст. | in-ticket | | spec §11 → T01 |
| R26 | минимальный unit-тест для парсера требований | in-ticket | | spec §16 → T01 |
| R27 | `README.md` с инструкцией по установке и использованию | in-ticket | | spec §17 → T03 |
| R28 | `CHANGELOG.md` с версией 0.1.0. | in-ticket | | spec §18 → T03 |
| R29 | В `package.json` обязательно заполни поля: `name`, `version`, `description`, `repository` (ссылка на GitHub-репозиторий), `license`, `author`, `main`/`exports` (указывают на собранный JS), `files` (включает собранные файлы, `cordis.patch.yml`, `README.md`), `engines.dsh`, `dsh.bundle.patch`. | in-ticket | | spec §2 → T01 |
| R30 | В настройках GitHub-репозитория (раздел «About») добавь **topic `dsh-plugin`**. | in-ticket | см. G04 | spec §23 → T03 |
| R31 | Убедись, что `cordis.patch.yml` лежит в корне (или по пути, указанному в `dsh.bundle.patch`). | in-ticket | | spec §4 → T01 |
| R32 | Локально проверь установку через `dsh plugin --profile test add <путь-к-пакету>` (или через `npm link`). | in-ticket | | spec §21 → T03 |
| R33 | Убедись, что после установки: виджет появляется в боковой панели, инструменты доступны, состояние сохраняется. | in-ticket | | spec §21 → T03 |
| R34 | Команды для выполнения (их выполнит пользователь, но ты должен **подготовить всё** и описать в `README.md` раздел «Публикация»): `npm login`, `npm publish --access public`. | in-ticket | | spec §19 → T03 |
| R35 | Проверь, что пакет корректно устанавливается через `npm install <имя-пакета>` в тестовом проекте. | in-ticket | до публикации проверяется на `npm pack`-архиве в тестовом проекте | spec §22 → T03 |
| R36 | Создай в репозитории проекта файл `awesome-dsh-plugin-entry.yml` (или в `docs/`), содержащий готовую YAML-запись для каталога `awesome-dsh-plugin/awesome-dsh-plugin` (путь `data/plugins/<owner>__<repo>.yml`). | in-ticket | | spec §20 → T03 |
| R37 | Поля: URL репозитория, категория (`workflow` или `automation`), описание на английском и китайском, имя автора, ссылка на npm-пакет. | in-ticket | | spec §20 → T03 |
| R38 | В `README.md` опиши пошагово, как пользователь может открыть PR в `awesome-dsh-plugin` (форк → добавить YAML → PR). | in-ticket | | spec §20 → T03 |
| R39 | `README.md` должен содержать разделы: «Что делает плагин», «Установка» (через npm и вручную), «Использование» (список инструментов и примеры), «Ограничения MVP», «Публикация» (для мейнтейнера), «Участие в каталогах» (как попасть в awesome-dsh-plugin). | in-ticket | | spec §17 → T03 |
| R40 | Субагент может выполнить задачу, созданную через `guardian_add_task`. | in-ticket | | spec §8 → T01 |
| R41 | `guardian_blind_accept` возвращает отчёт о несоответствиях. | in-ticket | | spec §10 → T01 |
| R42 | Состояние сохраняется между сессиями. | in-ticket | | spec §5 → T01 |
| R43 | В финальном отчёте явно перечисли, какие команды пользователю нужно выполнить. | in-ticket | | spec §19 → T03 |
| R44 | Порядок публикации (для README и отчёта): сначала GitHub + topic `dsh-plugin` (может автоматически привести к появлению в каталогах), затем `npm publish` (обязательно для установки одной командой), затем PR в `awesome-dsh-plugin` (максимальная видимость в курируемых витринах). | in-ticket | | spec §19 → T03 |
| R45 | Изоляция контекста: каждая задача — отдельный субагент. | in-ticket | | spec §8 → T01 |
| G01 | Skill, который учит модель работать через `guardian_*` (ответ «Ок, всё» на вопрос 4) | in-ticket | брифинг, раунд 1 | spec §15 → T02 |
| G02 | Отмена требования — только через диалог подтверждения DSH; без «да» пользователя статус не меняется (ответ «Ок, всё» на вопрос 2) | in-ticket | брифинг, раунд 1; уточняет R12 | spec §9 → T01 |
| G03 | Автор Aleksej Voronin, лицензия MIT, README на английском, раздел «Публикация» продублирован по-русски (ответ «Ок, всё» на вопрос 3) | in-ticket | брифинг, раунд 1; уточняет R29, R37, R39 | spec §2, 17 → T03 |
| G04 | После приёмки агент пушит код в `mrAibo/Schopfloor_DSH` и ставит topic `dsh-plugin`, спросив отдельно (ответ «Ок, всё» на вопрос 3) | in-ticket | брифинг, раунд 1; уточняет R30, R44 | spec §23 → T03 |
| G05 | Седьмой инструмент `guardian_add_requirement`: дописывает пункт с новым номером, ничего не сбрасывая (ответ «Ок, всё», доп. раунд, вопрос 1) | in-ticket | доп. раунд брифинга | spec §6.2 → T01 |
| G06 | Требования отмечает выполненными модель через `guardian_update_requirement`; завершённая задача и отчёт слепой приёмки статусы требований сами не меняют (ответ «Ок, всё», вопрос 2) | in-ticket | доп. раунд брифинга | spec §8, §10 → T01 |
| G07 | При `guardian_init` с `replace` прежний манифест сохраняется в `.dsh/guardian-archive/<дата>.json` (ответ «Ок, всё», вопрос 3) | in-ticket | доп. раунд брифинга | spec §6.1 → T01 |
| G08 | `icon.svg` и подписи вкладки на en / zh / ru (ответ «Ок, всё», вопрос 4) | in-ticket | доп. раунд брифинга | spec §12.1 → T02 |
| G09 | GitHub Actions: сборка и тесты на каждый push, значок в README (ответ «Ок, всё», вопрос 5) | in-ticket | доп. раунд брифинга | spec §24 → T03 |
| G10 | `dsh-plugin` в `keywords` в `package.json`, чтобы пакет находился в поиске npm (ответ «Да, внести») | in-ticket | находки из archify-dsh | spec §2 → T01 |
