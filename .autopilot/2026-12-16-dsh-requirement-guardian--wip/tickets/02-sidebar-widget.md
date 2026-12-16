# 02 — Вкладка «Guardian» в правой панели, иконка, языки и Skill

**Требования:** R16, R17, R18, G01, G08
**Зависит от:** 01
**Зона:** `client.js` · `skills/` · `icon.svg` · `locale/` · `package.json` · `cordis.patch.yml` · `src/index.ts` · `src/http.ts`
**Волна:** 2
**Ревью:** нет
**Модель:** обычная
**Класс:** обычный
**Риск:** обычный
**Причина класса:** клиентский компонент по образцу dsh-better-sidebar и регистрация Skill; API описан в notes.md

## Что должно заработать

В правой боковой панели сессии DSH (меню «+»/guide) есть вкладка «Guardian»: прогресс-бар «N из M готово», список требований с цветными индикаторами статуса, активные задачи. Она опрашивает `/guardian/api/state` (тикет 01) и перерисовывается, когда меняется `revision`. Без манифеста — пустое состояние с подсказкой «вызовите guardian_init».
Клиент — ручной JS (`client.js`, JSDoc), классический скрипт под `window.__ModuleLoader__.load`, React берётся из `require('react')` хоста; тема — CSS-переменные `--dsw-alias-*`. Образцы — официальный навык cordis-plugin-development (`templates/decoration/client.js`, `references/ui-plugin.md`) и `dsh-better-sidebar` (`src/client/native/index.ts`), пути в `notes.md`.
У пакета есть иконка `icon.svg` (в `exports["./icon"]` и `files`); заголовок вкладки, guide-запись, подписи статусов и пустого состояния — на en / zh / ru по языку DSH, по умолчанию en.
Skill `skills/requirement-guardian/SKILL.md` учит модель порядку: `guardian_init` (новые требования по ходу — `guardian_add_requirement`) → `guardian_add_task` на каждую задачу → `guardian_update_requirement` → `guardian_blind_accept`; `guardian_resume` после сбоя; отменяет требование только пользователь. Подключается не кодом, а второй строкой `cordis.patch.yml` со штатным `@deepseek-ai/dsh-skill-filesystem` (`providerName` плагина, `includeDefaultRoots: true`, `bundledSkillDir` через `!!js` → папка `skills` установленного `dsh-requirement-guardian`) — точно по образцу `@tt-a1i/archify-dsh`, разобранному в `notes.md`.

## Из брифа, дословно

> «UI: компактный виджет в боковой панели DSH (слот `sidebar.panellist` или аналогичный). Показывает: список требований с цветовыми индикаторами статуса, активные задачи, прогресс-бар. Обновляется при изменении состояния.»
> «Минималистичный UI в духе DSH (не тяжёлый HTML-дашборд, а компактный виджет в боковой панели).»
> Дополнение: «Виджет — вкладка в правой боковой панели сессии (`sidebar.right`), а не иконка `sidebar.panellist`.» — «Ок, всё»
> Дополнение: «Добавить `icon.svg` и подписи вкладки на en / zh / ru.» — «Ок, всё»
> Дополнение: «Skill поставлять как archify-dsh: строкой штатного `@deepseek-ai/dsh-skill-filesystem` в `cordis.patch.yml` с `bundledSkillDir`, указывающим на папку `skills` установленного пакета, вместо `ctx.skills`.» — «Да, внести»
> Дополнение: «Добавить короткий Skill, который учит модель работать через `guardian_*`.» — «Ок, всё»

## Разделы спецификации

Истории 12, 12.1, 15; «Решения по реализации» — вкладка правой панели, опрос HTTP, клиент без сборщика.

## Критерии приёмки

- [ ] `client.js` регистрирует тип вкладки `kind: 'guardian'` (id `dsh-requirement-guardian:panel`) в `sidebarRightTabs` с guide-записью и тело в слоте `sidebar.right.pane.tab`; в DSH вкладка открывается из «+» правой панели.
- [ ] Вкладка показывает прогресс-бар и счёт «N из M», требования с цветом по статусу (open серый, in-progress синий, done зелёный, cancelled красный и зачёркнут), активные задачи (`running`) с их требованиями; пустое состояние с подсказкой.
- [ ] После вызова инструмента, меняющего состояние, вкладка обновляется не позже чем через 3 с без перезагрузки страницы.
- [ ] `icon.svg` в корне пакета, в `exports["./icon"]` и `files`; подписи вкладки есть на en, zh, ru и переключаются по языку DSH.
- [ ] Ошибка запроса не роняет вкладку — короткое сообщение и повтор опроса.
- [ ] `skills/requirement-guardian/SKILL.md` с frontmatter `name`, `description` и порядком работы; `cordis.patch.yml` содержит строку `@deepseek-ai/dsh-skill-filesystem` с `includeDefaultRoots: true` и `bundledSkillDir` на `skills` пакета (YAML разбирается; выражение `!!js` использует только `node:path`/`node:module`); `skills` входит в `files`.
- [ ] `npm run check` зелёный.
