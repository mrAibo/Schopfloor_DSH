window.STATE =
{
  "schemaVersion": 1,
  "version": 2,
  "slug": "dsh-requirement-guardian",
  "dir": "2026-12-16-dsh-requirement-guardian--wip",
  "title": "Плагин dsh-requirement-guardian для DeepSeek Harness",
  "mode": "interview",
  "depth": "normal",
  "kind": "task",
  "tier": "T1",
  "strictRouting": true,
  "gateSigned": true,
  "sequentialHost": false,
  "spendLedger": [],
  "isolateTickets": false,
  "briefFile": "2026-12-16-brief.md",
  "memoryFile": "AGENTS.md",
  "memoryOwner": "autopilot",
  "skillDir": "C:/Users/crown/.claude/skills/shopfloor",
  "baseCommit": null,
  "startedAt": "2026-12-16T22:12:19+01:00",
  "updatedAt": "2026-12-16T22:22:23+01:00",
  "finishedAt": null,
  "stages": [
    {
      "id": "preflight",
      "status": "done",
      "startedAt": "2026-12-16T22:12:19+01:00",
      "segments": [
        {
          "startedAt": "2026-12-16T22:12:19+01:00",
          "finishedAt": "2026-12-16T22:12:30+01:00"
        }
      ],
      "finishedAt": "2026-12-16T22:12:30+01:00"
    },
    {
      "id": "manifest",
      "status": "done",
      "segments": [
        {
          "startedAt": "2026-12-16T22:12:30+01:00",
          "finishedAt": "2026-12-16T22:13:03+01:00"
        }
      ],
      "startedAt": "2026-12-16T22:12:30+01:00",
      "finishedAt": "2026-12-16T22:13:03+01:00"
    },
    {
      "id": "briefing",
      "status": "done",
      "segments": [
        {
          "startedAt": "2026-12-16T22:13:03+01:00",
          "finishedAt": "2026-12-16T22:15:46+01:00"
        }
      ],
      "startedAt": "2026-12-16T22:13:03+01:00",
      "finishedAt": "2026-12-16T22:15:46+01:00"
    },
    {
      "id": "spec",
      "status": "done",
      "segments": [
        {
          "startedAt": "2026-12-16T22:15:46+01:00",
          "finishedAt": "2026-12-16T22:21:01+01:00"
        }
      ],
      "startedAt": "2026-12-16T22:15:46+01:00",
      "finishedAt": "2026-12-16T22:21:01+01:00"
    },
    {
      "id": "plan",
      "status": "active",
      "segments": [
        {
          "startedAt": "2026-12-16T22:21:01+01:00",
          "finishedAt": null
        }
      ],
      "startedAt": "2026-12-16T22:21:01+01:00"
    },
    {
      "id": "build",
      "status": "pending"
    },
    {
      "id": "review",
      "status": "pending"
    },
    {
      "id": "final",
      "status": "pending"
    }
  ],
  "requirements": {
    "total": 49,
    "done": 0,
    "inTicket": 49,
    "inSpec": 0,
    "placeholder": 0,
    "deferred": 0,
    "dropped": 0
  },
  "tickets": [
    {
      "id": "01",
      "title": "Ядро плагина: состояние, парсер, шесть инструментов, субагенты",
      "requirements": [
        "R01",
        "R02",
        "R03",
        "R04",
        "R05",
        "R06",
        "R07",
        "R08",
        "R09",
        "R10",
        "R11",
        "R12",
        "R13",
        "R14",
        "R15",
        "R19",
        "R20",
        "R22",
        "R23",
        "R24",
        "R25",
        "R26",
        "R29",
        "R31",
        "R40",
        "R41",
        "R42",
        "R45",
        "G02"
      ],
      "blockedBy": [],
      "wave": 1,
      "zone": [
        "src/",
        "package.json",
        "package-lock.json",
        "tsconfig.json",
        "cordis.patch.yml",
        ".npmignore"
      ],
      "review": "да — фундамент",
      "model": "обычная",
      "repro": false,
      "testsEdit": null,
      "fingerprint": "049902ca94b71ba0ee65c4a53c8a17201837e55acd7745785b7a7365298e2652",
      "status": "pending",
      "retries": 0,
      "repairs": 0
    },
    {
      "id": "02",
      "title": "Вкладка «Guardian» в правой панели и Skill",
      "requirements": [
        "R16",
        "R17",
        "R18",
        "G01"
      ],
      "blockedBy": [
        "01"
      ],
      "wave": 2,
      "zone": [
        "client.js",
        "skills/",
        "src/index.ts",
        "src/skill.ts",
        "src/http.ts"
      ],
      "review": "нет",
      "model": "обычная",
      "repro": false,
      "testsEdit": null,
      "fingerprint": "7bd53007537242f476578973bc39e57ba530a8eac82542c0da07df4d4fc09985",
      "status": "pending",
      "retries": 0,
      "repairs": 0
    },
    {
      "id": "03",
      "title": "Документация, запись для каталога, проверка установки",
      "requirements": [
        "R21",
        "R27",
        "R28",
        "R30",
        "R32",
        "R33",
        "R34",
        "R35",
        "R36",
        "R37",
        "R38",
        "R39",
        "R43",
        "R44",
        "G03",
        "G04"
      ],
      "blockedBy": [
        "01",
        "02"
      ],
      "wave": 3,
      "zone": [
        "README.md",
        "CHANGELOG.md",
        "LICENSE",
        "awesome-dsh-plugin-entry.yml",
        "docs/"
      ],
      "review": "нет",
      "model": "обычная",
      "repro": false,
      "testsEdit": null,
      "fingerprint": "b9adbba4dd8bd087f2c560d2c473af7fdcfd35fc2fe94f54ed1c33f6a6dc4de1",
      "status": "pending",
      "retries": 0,
      "repairs": 0
    }
  ],
  "tests": null,
  "usageEvents": [],
  "budgetTokens": null,
  "debt": {
    "placeholders": [],
    "assumptions": [],
    "emptyEnv": []
  },
  "additions": [],
  "coverage": {
    "found": 1,
    "fixed": 1,
    "deferred": 0,
    "items": [
      "R21 — названные в брифе референсы вписаны в историю 14; 881047/dsh-Schopfloor не найден на GitHub"
    ]
  },
  "concerns": [],
  "blockingFindings": [],
  "blind": null,
  "beats": [
    "2026-12-16T22:12:19+01:00",
    "2026-12-16T22:12:30+01:00",
    "2026-12-16T22:12:40+01:00",
    "2026-12-16T22:13:03+01:00",
    "2026-12-16T22:14:25+01:00",
    "2026-12-16T22:15:45+01:00",
    "2026-12-16T22:15:46+01:00",
    "2026-12-16T22:20:05+01:00",
    "2026-12-16T22:20:56+01:00",
    "2026-12-16T22:21:01+01:00",
    "2026-12-16T22:22:15+01:00",
    "2026-12-16T22:22:23+01:00"
  ],
  "rev": 16,
  "waiting": null,
  "waits": [
    {
      "kind": "briefing",
      "from": "2026-12-16T22:14:25+01:00",
      "to": "2026-12-16T22:15:45+01:00"
    }
  ],
  "log": [
    {
      "t": "2026-12-16T22:12:19+01:00",
      "k": "init"
    },
    {
      "t": "2026-12-16T22:12:30+01:00",
      "k": "stage",
      "id": "manifest",
      "act": "start"
    },
    {
      "t": "2026-12-16T22:13:03+01:00",
      "k": "stage",
      "id": "briefing",
      "act": "start"
    },
    {
      "t": "2026-12-16T22:14:25+01:00",
      "k": "ask",
      "kind": "briefing",
      "note": "четыре вопроса — где виджет, как отменять требование, метаданные и GitHub, Skill для агента"
    },
    {
      "t": "2026-12-16T22:15:45+01:00",
      "k": "answered",
      "kind": "briefing"
    },
    {
      "t": "2026-12-16T22:15:46+01:00",
      "k": "gate",
      "g": "G1",
      "ok": false,
      "open": 49,
      "total": 49
    },
    {
      "t": "2026-12-16T22:15:46+01:00",
      "k": "stage",
      "id": "spec",
      "act": "start"
    },
    {
      "t": "2026-12-16T22:20:05+01:00",
      "k": "tier",
      "v": "T2"
    },
    {
      "t": "2026-12-16T22:20:05+01:00",
      "k": "gate",
      "g": "G1",
      "ok": true,
      "open": 0,
      "total": 49
    },
    {
      "t": "2026-12-16T22:20:56+01:00",
      "k": "gate",
      "g": "G2",
      "ok": true,
      "found": 1,
      "fixed": 1,
      "deferred": 0
    },
    {
      "t": "2026-12-16T22:21:01+01:00",
      "k": "stage",
      "id": "plan",
      "act": "start"
    },
    {
      "t": "2026-12-16T22:22:15+01:00",
      "k": "tier",
      "v": "T1"
    },
    {
      "t": "2026-12-16T22:22:15+01:00",
      "k": "tickets",
      "n": 3
    },
    {
      "t": "2026-12-16T22:22:15+01:00",
      "k": "gate",
      "g": "G3",
      "ok": false,
      "problems": 1
    },
    {
      "t": "2026-12-16T22:22:23+01:00",
      "k": "tickets",
      "n": 3
    },
    {
      "t": "2026-12-16T22:22:23+01:00",
      "k": "gate",
      "g": "G3",
      "ok": true,
      "problems": 0
    }
  ],
  "reqList": [
    {
      "id": "R01",
      "text": "разработать и подготовить к публикации плагин dsh-requirement-guardian для DeepSeek Harness (https://github.com/mrAibo/Schopfloor_DSH)",
      "status": "in-ticket"
    },
    {
      "id": "R02",
      "text": "DSH >= 0.2.1-rc.5 (указывай engines.dsh в package.json).",
      "status": "in-ticket"
    },
    {
      "id": "R03",
      "text": "Node.js ^22.19 || >=24.",
      "status": "in-ticket"
    },
    {
      "id": "R04",
      "text": "TypeScript (или JavaScript с JSDoc, если проще для MVP).",
      "status": "in-ticket"
    },
    {
      "id": "R05",
      "text": "Плагин Cordis: экспорт apply(ctx) или класс-сервис.",
      "status": "in-ticket"
    },
    {
      "id": "R06",
      "text": "если пишешь на TypeScript, настрой сборку в JavaScript (например, tsc или esbuild) и включи собранные файлы в files в package.json. Пользователи без компилятора должны иметь возможность установить пакет.",
      "status": "in-ticket"
    },
    {
      "id": "R07",
      "text": "Сервис ctx.requirementGuardian: хранит манифест требований и статусы в JSON-файле (.dsh/guardian-state.json в корне проекта).",
      "status": "in-ticket"
    },
    {
      "id": "R08",
      "text": "guardian_init — принимает текст требований, создаёт нумерованный манифест.",
      "status": "in-ticket"
    },
    {
      "id": "R09",
      "text": "Убедись, что guardian_init корректно парсит нумерованный список (или создаёт его из произвольного текста).",
      "status": "in-ticket"
    },
    {
      "id": "R10",
      "text": "guardian_status — возвращает текущее состояние (требования, статусы, активные задачи).",
      "status": "in-ticket"
    },
    {
      "id": "R11",
      "text": "guardian_add_task — создаёт задачу, привязанную к одному или нескольким requirementIds, и запускает субагента через ctx.subagents.spawn.",
      "status": "in-ticket"
    },
    {
      "id": "R12",
      "text": "guardian_update_requirement — меняет статус требования (только пользователь может «отменить»).",
      "status": "in-ticket"
    },
    {
      "id": "R13",
      "text": "guardian_blind_accept — запускает финального субагента, который получает только исходный текст требований и путь к проекту, и возвращает список несоответствий.",
      "status": "in-ticket"
    },
    {
      "id": "R14",
      "text": "guardian_resume — загружает состояние из файла (для возобновления после сбоя).",
      "status": "in-ticket"
    },
    {
      "id": "R15",
      "text": "Субагенты: используй ctx.subagents.spawn (режим in-process). Не пиши свой механизм исполнения.",
      "status": "in-ticket"
    },
    {
      "id": "R16",
      "text": "UI: компактный виджет в боковой панели DSH (слот sidebar.panellist или аналогичный).",
      "status": "in-ticket"
    },
    {
      "id": "R17",
      "text": "Показывает: список требований с цветовыми индикаторами статуса, активные задачи, прогресс-бар.",
      "status": "in-ticket"
    },
    {
      "id": "R18",
      "text": "Обновляется при изменении состояния.",
      "status": "in-ticket"
    },
    {
      "id": "R19",
      "text": "Не переусложняй. Цель MVP — работающий плагин, а не полный аналог Schopfloor",
      "status": "in-ticket"
    },
    {
      "id": "R20",
      "text": "Параллельные волны и сложные гейты можно добавить позже (но заложи архитектуру, чтобы их было легко добавить).",
      "status": "in-ticket"
    },
    {
      "id": "R21",
      "text": "Используй существующие плагины как референс: dsh-orchestrate (паттерны оркестрации), dsh-sidebar-suite (UI), 881047/dsh-Schopfloor (подход к Skill).",
      "status": "in-ticket"
    },
    {
      "id": "R22",
      "text": "package.json (с полем dsh.bundle.patch), cordis.patch.yml, src/index.ts.",
      "status": "in-ticket"
    },
    {
      "id": "R23",
      "text": "guardian_add_task создаёт задачу и запускает субагента через ctx.subagents.spawn с промптом, содержащим описание задачи и релевантные требования.",
      "status": "in-ticket"
    },
    {
      "id": "R24",
      "text": "guardian_blind_accept формирует промпт для субагента-аудитора.",
      "status": "in-ticket"
    },
    {
      "id": "R25",
      "text": "guardian_resume читает файл состояния и восстанавливает контекст.",
      "status": "in-ticket"
    },
    {
      "id": "R26",
      "text": "минимальный unit-тест для парсера требований",
      "status": "in-ticket"
    },
    {
      "id": "R27",
      "text": "README.md с инструкцией по установке и использованию",
      "status": "in-ticket"
    },
    {
      "id": "R28",
      "text": "CHANGELOG.md с версией 0.1.0.",
      "status": "in-ticket"
    },
    {
      "id": "R29",
      "text": "В package.json обязательно заполни поля: name, version, description, repository (ссылка на GitHub-репозиторий), license, author, main/exports (указывают на собранный JS), files (включает собранные файлы, cordis.patch.yml, README.md), engin…",
      "status": "in-ticket"
    },
    {
      "id": "R30",
      "text": "В настройках GitHub-репозитория (раздел «About») добавь topic dsh-plugin.",
      "status": "in-ticket"
    },
    {
      "id": "R31",
      "text": "Убедись, что cordis.patch.yml лежит в корне (или по пути, указанному в dsh.bundle.patch).",
      "status": "in-ticket"
    },
    {
      "id": "R32",
      "text": "Локально проверь установку через dsh plugin --profile test add <путь-к-пакету> (или через npm link).",
      "status": "in-ticket"
    },
    {
      "id": "R33",
      "text": "Убедись, что после установки: виджет появляется в боковой панели, инструменты доступны, состояние сохраняется.",
      "status": "in-ticket"
    },
    {
      "id": "R34",
      "text": "Команды для выполнения (их выполнит пользователь, но ты должен подготовить всё и описать в README.md раздел «Публикация»): npm login, npm publish --access public.",
      "status": "in-ticket"
    },
    {
      "id": "R35",
      "text": "Проверь, что пакет корректно устанавливается через npm install <имя-пакета> в тестовом проекте.",
      "status": "in-ticket"
    },
    {
      "id": "R36",
      "text": "Создай в репозитории проекта файл awesome-dsh-plugin-entry.yml (или в docs/), содержащий готовую YAML-запись для каталога awesome-dsh-plugin/awesome-dsh-plugin (путь data/plugins/<owner>__<repo>.yml).",
      "status": "in-ticket"
    },
    {
      "id": "R37",
      "text": "Поля: URL репозитория, категория (workflow или automation), описание на английском и китайском, имя автора, ссылка на npm-пакет.",
      "status": "in-ticket"
    },
    {
      "id": "R38",
      "text": "В README.md опиши пошагово, как пользователь может открыть PR в awesome-dsh-plugin (форк → добавить YAML → PR).",
      "status": "in-ticket"
    },
    {
      "id": "R39",
      "text": "README.md должен содержать разделы: «Что делает плагин», «Установка» (через npm и вручную), «Использование» (список инструментов и примеры), «Ограничения MVP», «Публикация» (для мейнтейнера), «Участие в каталогах» (как попасть в awesome-ds…",
      "status": "in-ticket"
    },
    {
      "id": "R40",
      "text": "Субагент может выполнить задачу, созданную через guardian_add_task.",
      "status": "in-ticket"
    },
    {
      "id": "R41",
      "text": "guardian_blind_accept возвращает отчёт о несоответствиях.",
      "status": "in-ticket"
    },
    {
      "id": "R42",
      "text": "Состояние сохраняется между сессиями.",
      "status": "in-ticket"
    },
    {
      "id": "R43",
      "text": "В финальном отчёте явно перечисли, какие команды пользователю нужно выполнить.",
      "status": "in-ticket"
    },
    {
      "id": "R44",
      "text": "Порядок публикации (для README и отчёта): сначала GitHub + topic dsh-plugin (может автоматически привести к появлению в каталогах), затем npm publish (обязательно для установки одной командой), затем PR в awesome-dsh-plugin (максимальная в…",
      "status": "in-ticket"
    },
    {
      "id": "R45",
      "text": "Изоляция контекста: каждая задача — отдельный субагент.",
      "status": "in-ticket"
    },
    {
      "id": "G01",
      "text": "Skill, который учит модель работать через guardian_ (ответ «Ок, всё» на вопрос 4)",
      "status": "in-ticket"
    },
    {
      "id": "G02",
      "text": "Отмена требования — только через диалог подтверждения DSH; без «да» пользователя статус не меняется (ответ «Ок, всё» на вопрос 2)",
      "status": "in-ticket"
    },
    {
      "id": "G03",
      "text": "Автор Aleksej Voronin, лицензия MIT, README на английском, раздел «Публикация» продублирован по-русски (ответ «Ок, всё» на вопрос 3)",
      "status": "in-ticket"
    },
    {
      "id": "G04",
      "text": "После приёмки агент пушит код в mrAibo/Schopfloor_DSH и ставит topic dsh-plugin, спросив отдельно (ответ «Ок, всё» на вопрос 3)",
      "status": "in-ticket"
    }
  ],
  "gates": {
    "G1": {
      "ok": true,
      "at": "2026-12-16T22:20:05+01:00",
      "open": 0,
      "total": 49
    },
    "G2": {
      "ok": true,
      "at": "2026-12-16T22:20:56+01:00",
      "found": 1,
      "fixed": 1,
      "deferred": 0
    },
    "G3": {
      "ok": true,
      "at": "2026-12-16T22:22:23+01:00",
      "problems": 0
    }
  },
  "result": null,
  "gateMark": "ba2db28ecfb34334d5052e910728657ed2f83f7bf8ace1bf0b29522bcf0a2849",
  "skillVersion": "2.8.0",
  "spend": {
    "byRole": {},
    "byModel": {},
    "byTicket": {}
  },
  "history": [],
  "logFailures": 0,
  "planContractDigest": "73eea9d0813553a203a32cd29235edb16e26f8264e900772584e35be7ff7f5bf",
  "planValidationDigest": "c967d85e681536636ffb002ae721e5be21f452dbecf3dcb3507897d74dc03e10"
}
