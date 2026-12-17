<!-- autopilot:progress -->
# dsh-schopfloor — что осталось

Последняя сборка: `.autopilot/2026-12-16-dsh-requirement-guardian/` — плагин собран, тесты зелёные (текущее число — в выводе `npm run check`), слепая приёмка сошлась (25 из 25); 2026-12-17 проверены headless-запуск, guard аудитора, задача субагента и модели по ролям.

## Договорились — не пересматривать

- Автор Aleksej Voronin, лицензия MIT, README на английском, «Публикация» продублирована по-русски — бриф, дополнения.
- Требование снимается только через диалог с пользователем; статусы требований ставит модель, а не задачи и не приёмка — бриф, дополнения.
- Push в `mrAibo/Schopfloor_DSH` и topic `dsh-plugin` — только после отдельного вопроса; `npm publish` и PR в каталог — за пользователем.
- Skill подключается через `@deepseek-ai/dsh-skill-filesystem` и `cordis.patch.yml`, не через `ctx.skills`.
- Пользовательские имена: npm-пакет `dsh-schopfloor`, вкладка `Schopfloor`, Skill `schopfloor`; технические `guardian_*` и `.dsh/guardian-state.json` оставлены для совместимости — указание пользователя от 2026-12-17.

## Не доделано

- Push ветки `fix/repo-review-improvements` и PR #1 сделаны; topic `dsh-plugin` не добавлен — ждёт отдельного вопроса.
- `npm publish` и PR в `awesome-dsh-plugin` — за пользователем; поля `awesome-dsh-plugin-entry.yml` не сверены со схемой каталога.
- Живая проверка в DSH: 2026-12-17 в headless-профиле проверены `guardian_init`, `guardian_blind_accept`, preset `schopfloor-auditor` и guard (попытки `write`, `pwsh` и `guardian_update_requirement` отклонены), а также `guardian_add_task` и разные модели для task/auditor (task — `modlens-our-free-model/z-ai/glm-5.3:free`, auditor — `deepseek-official/deepseek-flash`); задача создала файл и затем получила внешний `429 RATE_LIMIT` от провайдера. Вкладка проверена вживую в DSH Desktop 0.2.3-alpha.4: до переименования (как Guardian) — открытие из правой панели, пустое состояние и SSE-обновления после `guardian_init` и `guardian_update_requirement`; демо-состояние удалено. После переименования `dsh-schopfloor` 0.1.0 установлен и включён в desktop-профиль (после отключения несовместимого `dsh-mobile-plugin` и удаления старого `dsh-requirement-guardian`); после перезапуска DSH Desktop вкладка **Schopfloor** открыта из правой панели и показывает пустое состояние. Не проверены вживую: диалог отмены, end-to-end вызов Skill, SSE после переименования и установка `.tgz` через CLI `dsh plugin add`.
- GitHub Actions на сервере: PR #1 (head `9d23fda`) — все 4 проверки прошли.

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
- 2026-12-17 — по внешнему аудиту: межпроцессный lock и CAS по `revision`, `guardian_resume` различает живые и потерянные задачи, строгая проверка состояния и полей с отдельными кодами ошибок, исправлен parser, вкладка переведена на SSE с токенами темы и полным отображением состояния, удалены неиспользуемые `locale/*.json`, CI проверяет установку и импорт tarball, документация и счётчик тестов обновлены.
- 2026-12-17 — пользовательские имена переименованы в Schopfloor: npm-пакет `dsh-schopfloor`, вкладка `Schopfloor`, Skill `schopfloor`, preset `schopfloor-auditor`, guard `dsh-schopfloor/auditor`; `guardian_*` и `.dsh/guardian-state.json` оставлены для совместимости. Добавлен тест fallback корня без `.git`; на практике подтверждено создание `.dsh/guardian-state.json` в самой рабочей папке — по замечанию пользователя о длинном имени Skill.
- 2026-12-17 — попытка установить `dsh-schopfloor` в desktop-профиль не прошла из-за существующего состояния `dsh-mobile-plugin`; старый `dsh-requirement-guardian` оставлен рабочим, диагностика Plugin Manager сообщена пользователю — попутная установка после переименования.
- 2026-12-17 — `dsh-mobile-plugin` отключён, старый `dsh-requirement-guardian` удалён из desktop-профиля, `dsh-schopfloor` 0.1.0 установлен и активирован после перезапуска DSH Desktop; вкладка **Schopfloor** открыта вживую, описание обновлено по факту — установка после переименования.
