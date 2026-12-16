# Заметки разведки — API DSH (установленный DSH 0.2.2-rc.1)

Источники: R = `C:/Users/crown/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai`,
B = `C:/Users/crown/AppData/Roaming/npm/node_modules/dsh-better-sidebar` (сторонний бандл с клиентским UI),
SK = `R/dsh-agent-preset/skills/cordis-plugin-development` (официальный навык: `SKILL.md`, `references/host-plugin.md`, `references/ui-plugin.md`, `references/practices.md`, `templates/decoration/*`).

## Бандл
- `package.json`: `"type":"module"`, `exports: {".": host, "./client": client}`, `dsh.bundle.patch: "./cordis.patch.yml"`, `dsh.client: {platform:"web", inject:["@deepseek-ai/dsh-client-ui-slots","@deepseek-ai/dsh-client-ui-sidebar-right"]}`. Пример — SK/templates/decoration/package.json, B/package.json.
- `cordis.patch.yml`: одна строка `- insert: [{ id: guardian, name: 'dsh-requirement-guardian', config: {} }]` — хост и клиент одной строкой.
- Клиент — НЕ ES-модуль: классический скрипт `window.__ModuleLoader__.load({ id: '<имя пакета>', factory(require){ const React=require('react'); return { inject:[...], apply(ctx){...} } } })` (SK/templates/decoration/client.js). Хост даёт `react`, `react-dom`, `react/jsx-runtime`. Свой React не бандлить; клиентские пакеты Harness не require-ить; тема — CSS-переменные `--dsw-alias-*`.
- `engines.dsh` необязателен и не проверяется сегодня (R/dsh-package-manifest/README.md), но бриф требует его указать.
- npm-пакеты `@deepseek-ai/dsh-tools` в реестре устарели (0.0.1-rc.1) — типы из них не брать, нужны локальные минимальные объявления.

## Инструмент на хосте
- `defineTool` из `@deepseek-ai/dsh-tools` (R/dsh-tools/lib/types/schema.d.ts:178-248); образец — R/dsh-tool-todo/lib/index.js. `ctx.tools.register(def)` возвращает disposer (обернуть в `ctx.effect`).
- `parameters` — по-свойственная спецификация `{ text:{type:'string',required:true,description} }`, вложенные объекты `type:'object', additionalProperties:false, properties`, перечисления `enum`.
- Ответ модели — `output.render(args, value) => [{type:'text', text}]`; `execute(args, exec)` возвращает значение.
- `exec`: `callId`, `agent?: Agent`, `signal`, … (R/dsh-tools/lib/types/contracts.d.ts). Нет cwd.

## Субагент
- `ctx.subagents.startActivation({ provider:'spawn', label, signal: exec.signal, delivery:'parent'|'caller', request:{ prompt:[{type:'text',text}], parent: exec.agent, cwd? } })` → `{ childId, result: Promise<SubagentResult>, dispose }`. Образец — R/dsh-tool-subagent/lib/index.js:431-474; типы — R/dsh-subagent/lib/types/types.d.ts.
- `SubagentResult.output: ContentBlock[]` (склеить `type==='text'`), `stopReason`.
- base-профиль монтирует `dsh-subagent` и `dsh-subagent-spawn-in-process` (providerName `spawn`) — R/dsh-base/cordis.patch.yml:363-369. Spawn-ребёнок не видит разговор родителя. Глубина `subagent.maxDepth` (по умолчанию 1).
- inject: `'subagents'`.

## Подтверждение пользователя
- inject `'userQuestions'`: `ctx.userQuestions.ask({ questions:[{ id, question, options:[{label:'Yes'},{label:'No'}], intent:{kind:'approval', approve:'Yes', reject:'No'} }], agent: exec.agent, signal })` → `{ answers:[{ id, selected:string[], custom? }] }`. Пустой `selected` — пропуск. Типы — R/dsh-user-questions/lib/types/types.d.ts; образец — R/dsh-tool-ask-user/lib/index.js.

## Вкладка правой панели (клиент)
- `ctx.inject(['sidebarRightTabs'], inj => inj.get('sidebarRightTabs').register({ id:'dsh-requirement-guardian:panel', kind:'guardian', priority:'extension', title:()=>'Guardian', guide:[{ id:'guardian', order:100, title, description, icon }] }))`.
- Тело: `ctx.slots.register({ name:'sidebar.right.pane.tab', key:'dsh-requirement-guardian:panel' }, Component)` (key = id). Образец — B/src/client/native/index.ts:84-346; README R/dsh-client-ui-sidebar-right «Extension seats».
- Открывается из «+»/guide правой панели или `ctx.sidebarRight.openTab('guardian')`.

## Хост → клиент
- Проще всего: `inject:['webServer']`, `ctx.effect(() => ctx.webServer.register({ kind:'prefix', path:'/guardian/api', handler: async (req,res)=>{...} }))`; клиент — `fetch('/guardian/api/...')`, конверт `{ok:true,value}`/`{ok:false,error:{code,message}}`. Образец — B/src/index.ts:895-924, B/src/client/api.ts:141, опрос — B `use-polling.ts`.

## Skill
- `ctx.skills.register({ name, description, content, ... })` (inject `'skills'`, R/dsh-skill/lib/types/index.d.ts) — поля проверить; запасной путь — `SKILL.md` в `<projectRoot>/.dsh/skills/<name>/SKILL.md` (frontmatter `name`, `description`).

## Skill из бандла — проверенный образец `@tt-a1i/archify-dsh` 1.2.0
Исходники: github.com/tt-a1i/archify, папка `integrations/deepseek-harness`. Его `cordis.patch.yml`:
```yaml
- insert:
    - id: archify-skill-filesystem
      name: '@deepseek-ai/dsh-skill-filesystem'
      config:
        providerName: archify-plugin
        includeDefaultRoots: true
        bundledSkillDir: !!js process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('@tt-a1i/archify-dsh/package.json')), 'skills')
```
`includeDefaultRoots: true` обязателен (с `false` пропадают личные и проектные Skill); цена — повторные предупреждения о тенях Skill в логе, когда штатная строка `skill-filesystem` тоже жива. Выражение `!!js` исполняется в процессе хоста — только `node:path`/`node:module`. В `keywords` пакета — `dsh-plugin`.

## Корень проекта
- inject `'workingDirectory'`: `ctx.workingDirectory.get(exec.agent.session)` — cwd сессии; корень — ближайший предок с `.git`, иначе cwd (так же делает dsh-skill-filesystem).

## Сборка и установка
- B: `tsc -p tsconfig.build.json` → `lib/` (+ tsdown для клиента). Официальные host-only бандлы без сборки.
- Установка: `dsh plugin --profile <name> add <path|pkg>`; pnpm должен быть в PATH (есть: pnpm 12.5.1). Локально: DSH 0.2.2-rc.1, Node v24.19.0.
