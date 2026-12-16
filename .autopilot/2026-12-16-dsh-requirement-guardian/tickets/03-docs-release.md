# 03 — Документация, запись для каталога, CI, проверка установки

**Требования:** R21, R27, R28, R30, R32, R33, R34, R35, R36, R37, R38, R39, R43, R44, G03, G04, G09
**Зависит от:** 01, 02
**Зона:** `README.md` · `CHANGELOG.md` · `LICENSE` · `awesome-dsh-plugin-entry.yml` · `docs/` · `.github/`
**Волна:** 3
**Ревью:** нет
**Модель:** обычная
**Класс:** обычный
**Риск:** обычный
**Причина класса:** документация плюс реальная проверка установки пакета в чистом профиле DSH и из npm-архива

## Что должно заработать

Пакет готов к публикации, и его можно найти. README на английском с разделами «What it does», «Installation» (npm и вручную/из пути), «Usage» (все семь инструментов с примерами, вкладка, Skill), «MVP limitations», «Publishing» (порядок: GitHub + topic `dsh-plugin` → `npm login`, `npm publish --access public` → PR в `awesome-dsh-plugin`; этот раздел продублирован по-русски), «Catalog listing» (форк `awesome-dsh-plugin/awesome-dsh-plugin` → файл `data/plugins/mrAibo__Schopfloor_DSH.yml` → PR), «References». `CHANGELOG.md` с `0.1.0`, `LICENSE` MIT (Aleksej Voronin, 2026). `awesome-dsh-plugin-entry.yml` в корне. GitHub Actions `.github/workflows/ci.yml`: на push и PR, Node 22 и 24, `npm ci` + `npm run check`; значок статуса в начале README.

Установка проверена по-настоящему, результат записан в `docs/install-check.md` (команды и что увидели):
- `dsh plugin --profile guardian-test add <путь к проекту>` в отдельном тестовом профиле (не трогать другие профили пользователя); профиль поднимается, семь инструментов видны, вкладка «Guardian» есть в правой панели (проверить в браузере), Skill `requirement-guardian` виден агенту, `guardian_init` пишет `.dsh/guardian-state.json`, после перезапуска DSH `guardian_status` видит то же состояние.
- `npm pack` → `npm install <tgz>` в пустом временном проекте вне репозитория; `import('dsh-requirement-guardian')` даёт `apply`; в архиве есть `lib/`, `client.js`, `cordis.patch.yml`, `skills/`, README, CHANGELOG, LICENSE, нет тестов и `src/` не обязателен.
Что проверить не удалось (например, сценарий, требующий входа в аккаунт DeepSeek для ответа модели) — честно перечислено в `docs/install-check.md`, без выдуманных результатов. Найденные дефекты кода — не чинить вне своей зоны, вернуть `BLOCKED` с описанием.

Референсы: читать (не исполнять, не копировать код) `dsh-orchestrate` (npm 0.3.0), `dsh-sidebar-suite` (github.com/YONAN1269/dsh-sidebar-suite); `881047/dsh-Schopfloor` на GitHub не найден на 2026-12-16 — так и написать, сославшись на методологию github.com/mrAibo/Shopfloor.

Push в GitHub и topic `dsh-plugin` делает не исполнитель, а оркестратор после приёмки и отдельного «да» пользователя: в тикете только инструкции в README.

## Из брифа, дословно

> «`README.md` должен содержать разделы: «Что делает плагин», «Установка» (через npm и вручную), «Использование» (список инструментов и примеры), «Ограничения MVP», «Публикация» (для мейнтейнера), «Участие в каталогах» (как попасть в awesome-dsh-plugin).»
> «`CHANGELOG.md` с версией 0.1.0.»
> «Создай в репозитории проекта файл `awesome-dsh-plugin-entry.yml` (или в `docs/`), содержащий готовую YAML-запись для каталога `awesome-dsh-plugin/awesome-dsh-plugin` (путь `data/plugins/<owner>__<repo>.yml`).»
> «Поля: URL репозитория, категория (`workflow` или `automation`), описание на английском и китайском, имя автора, ссылка на npm-пакет.»
> «В `README.md` опиши пошагово, как пользователь может открыть PR в `awesome-dsh-plugin` (форк → добавить YAML → PR).»
> «Локально проверь установку через `dsh plugin --profile test add <путь-к-пакету>` (или через `npm link`).»
> «Убедись, что после установки: виджет появляется в боковой панели, инструменты доступны, состояние сохраняется.»
> «Проверь, что пакет корректно устанавливается через `npm install <имя-пакета>` в тестовом проекте.»
> «Порядок публикации (для README и отчёта): сначала GitHub + topic `dsh-plugin` (может автоматически привести к появлению в каталогах), затем `npm publish` (обязательно для установки одной командой), затем PR в `awesome-dsh-plugin` (максимальная видимость в курируемых витринах).»
> «Используй существующие плагины как референс: `dsh-orchestrate` (паттерны оркестрации), `dsh-sidebar-suite` (UI), `881047/dsh-Schopfloor` (подход к Skill).»
> Дополнение: «Добавить GitHub Actions: сборка и тесты на каждый push, значок в README.» — «Ок, всё»
> Дополнение: «Автор Aleksej Voronin, лицензия MIT, README на английском, раздел «Публикация» продублирован по-русски; после приёмки агент сам пушит код в `mrAibo/Schopfloor_DSH` и ставит topic `dsh-plugin` — спросив отдельно перед этим» — «Ок, всё»

## Разделы спецификации

Истории 14, 17–24; «Вне рамок».

## Критерии приёмки

- [ ] README содержит все разделы, перечисленные выше; команды в «Installation» и «Publishing» соответствуют реальному пакету; «Publishing» есть и по-русски.
- [ ] `CHANGELOG.md` с записью `## 0.1.0 — 2026-12-16`; `LICENSE` MIT.
- [ ] `awesome-dsh-plugin-entry.yml` парсится как YAML и содержит URL репозитория, категорию `workflow`, описание en и zh, автора, ссылку на npm-пакет.
- [ ] `docs/install-check.md`: установка в профиле `guardian-test` выполнена, видимые результаты по инструментам, вкладке и сохранению состояния записаны; непроверенное перечислено.
- [ ] `npm pack` + установка архива в пустом проекте выполнены, `import` даёт `apply`, состав архива записан.
- [ ] `.github/workflows/ci.yml` валиден (YAML), запускает `npm ci` и `npm run check` на Node 22 и 24; значок в README указывает на этот workflow `mrAibo/Schopfloor_DSH`.
- [ ] `npm run check` зелёный.
