<!-- autopilot:progress -->
# dsh-requirement-guardian — что осталось

Последняя сборка: `.autopilot/2026-12-16-dsh-requirement-guardian/` — плагин собран, тесты зелёные (текущее число — в выводе `npm run check`), слепая приёмка сошлась (25 из 25); 2026-12-17 проверены headless-запуск и guard аудитора.

## Договорились — не пересматривать

- Автор Aleksej Voronin, лицензия MIT, README на английском, «Публикация» продублирована по-русски — бриф, дополнения.
- Требование снимается только через диалог с пользователем; статусы требований ставит модель, а не задачи и не приёмка — бриф, дополнения.
- Push в `mrAibo/Schopfloor_DSH` и topic `dsh-plugin` — только после отдельного вопроса; `npm publish` и PR в каталог — за пользователем.
- Skill подключается через `@deepseek-ai/dsh-skill-filesystem` и `cordis.patch.yml`, не через `ctx.skills`.

## Не доделано

- Push ветки `fix/repo-review-improvements` и PR #1 сделаны; topic `dsh-plugin` не добавлен — ждёт отдельного вопроса.
- `npm publish` и PR в `awesome-dsh-plugin` — за пользователем; поля `awesome-dsh-plugin-entry.yml` не сверены со схемой каталога.
- Живая проверка в DSH: 2026-12-17 в headless-профиле проверены `guardian_init`, `guardian_blind_accept`, preset `guardian-auditor` и guard (попытки `write` и `guardian_update_requirement` отклонены). Не проверены вживую: вкладка Guardian, `guardian_add_task`, диалог отмены, загрузка Skill, состояние после перезапуска, разные модели для task/auditor (в live обе роли шли на `deepseek-flash`) и установка `.tgz`.
- GitHub Actions на сервере ещё не запускались.

## Известные баги

- Нет.

## Правки без автопилота

<!-- дата — что — почему; пишет обычная сессия, следующая сборка разбирает -->

- 2026-12-16 — вкладка привязана к сессии DSH, валидация отмены больше не пишет состояние, закрыта гонка `replace` с `runner.run`/`updateTask`, сохранение повторяет `rename` при EPERM/EACCES/EBUSY на Windows, `docs/` включён в пакет, CI проверяет синтаксис `client.js` и состав пакета; добавлены тесты — по итогам ревью репозитория.
- 2026-12-16 — вкладка после рестарта DSH определяет корень по id сессии через `agents.get`/`workingDirectory.get` и `workspaceFiles.scopeOf`; запасной путь — карта из `guardian_*` — по замечанию к предыдущей правке.
- 2026-12-16 — `guardian_add_task` переводит требования в `in-progress` только после успешного старта субагента, поэтому упавший `runner.run` оставляет их `open`; исключение `workspaceFiles.scopeOf` теперь даёт пустое состояние, а не 500 — по замечанию к предыдущей правке.
- 2026-12-17 — слепая приёмка запускается в preset `guardian-auditor` с read-only инструментами; guard `dsh-requirement-guardian/auditor` разрешает только `read`/`glob`/`grep` внутри проекта, запрещает `.dsh/` и `~`-пути, отказывает при неопределённом корне; промпт больше не граница прав — по замечанию «закрой последний известный баг».
- 2026-12-17 — guard применяется только к агенту с пресетом `guardian-auditor` (живой пресет, затем записанный в сессии), чужие агенты сохраняют инструменты; добавлен выбор моделей по ролям `models.task`/`models.auditor` через `agentOptions`; в README явно указано, что старые DSH плагин не установят — по замечанию к предыдущей правке.
- 2026-12-17 — headless live-прогон подтвердил preset `guardian-auditor` и guard: аудитор не смог вызвать `write` и `guardian_update_requirement`, `audit-proof.txt` не создан; документация обновлена по факту проверки.
