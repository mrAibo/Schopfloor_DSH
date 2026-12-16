<!-- autopilot:progress -->
# dsh-requirement-guardian — что осталось

Последняя сборка: `.autopilot/2026-12-16-dsh-requirement-guardian/` — плагин собран, тесты зелёные (текущее число — в выводе `npm run check`), слепая приёмка сошлась (25 из 25), вживую в DeepSeek Harness не запускался.

## Договорились — не пересматривать

- Автор Aleksej Voronin, лицензия MIT, README на английском, «Публикация» продублирована по-русски — бриф, дополнения.
- Требование снимается только через диалог с пользователем; статусы требований ставит модель, а не задачи и не приёмка — бриф, дополнения.
- Push в `mrAibo/Schopfloor_DSH` и topic `dsh-plugin` — только после отдельного вопроса; `npm publish` и PR в каталог — за пользователем.
- Skill подключается через `@deepseek-ai/dsh-skill-filesystem` и `cordis.patch.yml`, не через `ctx.skills`.

## Не доделано

- Push ветки `fix/repo-review-improvements` и PR #1 сделаны; topic `dsh-plugin` не добавлен — ждёт отдельного вопроса.
- `npm publish` и PR в `awesome-dsh-plugin` — за пользователем; поля `awesome-dsh-plugin-entry.yml` не сверены со схемой каталога.
- Живая проверка в DSH: вкладка Guardian, `guardian_add_task`, `guardian_blind_accept`, диалог отмены, загрузка Skill, состояние после перезапуска — нужен вход в DeepSeek.
- GitHub Actions на сервере ещё не запускались.

## Известные баги

- Требования остаются in-progress после падения `runner.run`; `guardian_resume` помечает живые задачи interrupted.
- Аудитор «слеп» только промптом, не правами.

## Правки без автопилота

<!-- дата — что — почему; пишет обычная сессия, следующая сборка разбирает -->

- 2026-12-16 — вкладка привязана к сессии DSH, валидация отмены больше не пишет состояние, закрыта гонка `replace` с `runner.run`/`updateTask`, сохранение повторяет `rename` при EPERM/EACCES/EBUSY на Windows, `docs/` включён в пакет, CI проверяет синтаксис `client.js` и состав пакета; добавлены тесты — по итогам ревью репозитория.
- 2026-12-16 — вкладка после рестарта DSH определяет корень по id сессии через `agents.get`/`workingDirectory.get` и `workspaceFiles.scopeOf`; запасной путь — карта из `guardian_*` — по замечанию к предыдущей правке.
