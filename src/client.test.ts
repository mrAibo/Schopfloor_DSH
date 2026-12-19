import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

test('client passes sessionId from the slot props into the panel', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let plugin: any
  const calls: Array<{ url: string; init: any }> = []
  const react = {
    createElement(type: unknown, props: any, ...children: any[]) {
      return { type, props: { ...(props || {}), children: children.length <= 1 ? children[0] : children } }
    },
  }
  const cloud = {
    window: { __ModuleLoader__: { load(definition: unknown) { plugin = definition } } },
    navigator: { language: 'en' },
    __DSH_TRANSPORT__: {
      fetch: async (url: string, init: any) => {
        calls.push({ url, init })
        return { ok: true, json: async () => ({ ok: true, value: {} }) }
      },
    },
  }
  runInNewContext(source, cloud)
  const mod = plugin.factory((name: string) => {
    if (name === 'react') return react
    throw new Error(`unexpected module: ${name}`)
  })
  let render: ((props: Record<string, unknown>) => any) | undefined
  let titleRender: ((props: Record<string, unknown>) => any) | undefined
  let tabDefinition: any
  const ctx = {
    inject(_names: string[], callback: (injected: { get(name: string): { register(definition: unknown): () => void } }) => unknown) {
      callback({ get: () => ({ register(definition: unknown) { tabDefinition = definition; return () => {} } }) })
    },
    slots: {
      inject(_name: string, callback: () => unknown) { callback() },
      register(spec: { name: string }, renderer: (props: Record<string, unknown>) => any) {
        if (spec.name === 'sidebar.right.pane.tab') render = renderer
        if (spec.name === 'sidebar.right.pane.tab.title') titleRender = renderer
        return () => {}
      },
    },
  }
  mod.apply(ctx)
  assert.ok(render)
  assert.ok(titleRender)
  assert.equal(typeof tabDefinition.guide[0].icon, 'function')
  const guideIcon = tabDefinition.guide[0].icon({ size: 16 })
  assert.equal(guideIcon.type, 'svg')
  assert.equal(guideIcon.props.width, 16)
  const title = titleRender!({})
  assert.equal(title.type, 'span')
  assert.equal(title.props.children[0].type, tabDefinition.guide[0].icon)
  assert.equal(title.props.children[1].props.children, 'Schopfloor')
  const element = render!({
    sessionId: 'sess-42',
    useTabInfo: () => { throw new Error('the client must not read sessionId from tabInfo.tab') },
  })
  assert.equal(element.props.session, 'sess-42')
  assert.equal(typeof element.props.onStart, 'function')
  assert.equal(typeof element.props.onInit, 'function')
  assert.equal(typeof element.props.onAddRequirement, 'function')
  assert.equal(typeof element.props.onDone, 'function')
  assert.equal(typeof element.props.onBlind, 'function')
  assert.equal(typeof element.props.onCancel, 'function')

  await element.props.onInit('sess-42', '1. One\n2. Two')
  await element.props.onAddRequirement('sess-42', '3. Three')
  await element.props.onDone('sess-42', 'R03')
  await element.props.onBlind('sess-42')
  await element.props.onCancel('sess-42', 'R03')
  assert.deepEqual(calls.map((call) => call.url), [
    '/guardian/api/init', '/guardian/api/requirement', '/guardian/api/requirement-done',
    '/guardian/api/blind-accept', '/guardian/api/requirement-cancel',
  ])
  for (const call of calls) {
    assert.equal(call.init.method, 'POST')
    assert.equal(call.init.headers['content-type'], 'application/json')
  }
  assert.deepEqual(JSON.parse(calls[0]!.init.body), { session: 'sess-42', text: '1. One\n2. Two' })
  assert.deepEqual(JSON.parse(calls[1]!.init.body), { session: 'sess-42', text: '3. Three' })
  assert.deepEqual(JSON.parse(calls[2]!.init.body), { session: 'sess-42', id: 'R03' })
  assert.deepEqual(JSON.parse(calls[3]!.init.body), { session: 'sess-42' })
  assert.deepEqual(JSON.parse(calls[4]!.init.body), { session: 'sess-42', id: 'R03' })
})

test('client streams via SSE, renders the full state and uses theme tokens', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /\/guardian\/api\/events/)
  assert.doesNotMatch(source, /\/guardian\/api\/state/)
  assert.doesNotMatch(source, /\bsetInterval\b/)
  assert.match(source, /__DSH_TRANSPORT__/)
  assert.match(source, /EventSource/)
  assert.match(source, /acceptance\.report/)
  assert.match(source, /x\.error/)
  assert.match(source, /x\.summary/)
  assert.match(source, /r\.note/)
  assert.match(source, /var\(--dsw-alias-/)
  assert.doesNotMatch(source, /#[0-9a-f]{3,8}\b/i)
  assert.doesNotMatch(source, /rgba?\(/)
})

test('client has compact and detailed views, expandable quotes, a task timer and two-column acceptance', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /useState\('compact'\)/)
  assert.match(source, /mode === 'detailed'/)
  assert.match(source, /expanded\[r\.id\]/)
  assert.match(source, /blockquote/)
  assert.match(source, /formatDuration\(now - started\)/)
  assert.match(source, /evidence\.ok/)
  assert.match(source, /evidence\.failures/)
  assert.match(source, /verdictOf\(st\.acceptance\.report\)/)
  assert.match(source, /emptySteps/)
  assert.match(source, /setTimeout\(tick, 1000\)/)
})

test('client start button sends /schopfloor through the current session', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /inject:\s*\['slots', 'sessions'\]/)
  assert.match(source, /sessions\.binding\(sessionId\)/)
  assert.match(source, /text:\s*'\/schopfloor'/)
  assert.match(source, /'queue'/)
  assert.match(source, /onStart: startSkill/)
  assert.match(source, /t\.start/)
})

test('client keeps the start control in the header when requirements exist', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const button = source.indexOf('const startButton =')
  const empty = source.indexOf('if (!st)')
  const headerStart = source.indexOf('const header =')
  const activeSection = source.indexOf('const activeSection =')
  assert.ok(button > 0 && button < empty)
  assert.ok(headerStart > empty && activeSection > headerStart)
  const header = source.slice(headerStart, activeSection)
  assert.match(header, /startButton/)
  assert.match(header, /startErrorNote/)
})

test('client start button works after requirements are rendered', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let plugin: any
  let prompts: any[] = []
  let lastSource: any
  class FakeEventSource {
    onmessage: ((event: { data: string }) => void) | undefined
    constructor(public url: string) { lastSource = this }
    close() {}
  }

  let instance: any
  const React = {
    createElement(type: unknown, props: any, ...children: any[]) {
      return { type, props: { ...(props || {}), children: children.length <= 1 ? children[0] : children } }
    },
    useState(init: unknown) { return instance.useState(init) },
    useReducer(reducer: (value: any, action: any) => any, init: unknown) { return instance.useReducer(reducer, init) },
    useEffect(effect: () => unknown, deps: unknown[]) { instance.useEffect(effect, deps) },
  }

  const cloud = {
    window: { __ModuleLoader__: { load(definition: unknown) { plugin = definition } } },
    navigator: { language: 'en' },
    EventSource: FakeEventSource,
  }
  runInNewContext(source, cloud)
  const mod = plugin.factory((name: string) => {
    if (name === 'react') return React
    throw new Error(`unexpected module: ${name}`)
  })
  let renderSlot: ((props: Record<string, unknown>) => any) | undefined
  const ctx = {
    inject(_names: string[], callback: (injected: { get(name: string): { register(definition: unknown): () => void } }) => unknown) {
      callback({ get: () => ({ register: () => () => {} }) })
    },
    slots: {
      inject(_name: string, callback: () => unknown) { callback() },
      register(spec: { name: string }, renderer: (props: Record<string, unknown>) => any) {
        if (spec.name === 'sidebar.right.pane.tab') renderSlot = renderer
        return () => {}
      },
    },
    sessions: {
      binding(id: string) {
        assert.equal(id, 'sess-42')
        return { session: { prompt: async (...args: any[]) => { prompts.push(args); return { ok: true } } } }
      },
    },
  }
  mod.apply(ctx)
  assert.ok(renderSlot)
  const panelElement = renderSlot!({ sessionId: 'sess-42' })

  const mount = (root: any) => {
    let stateIndex = 0
    let depIndex = 0
    const states: any[] = []
    const reducers: any[] = []
    const deps: any[] = []
    let effects: Array<{ fn: () => unknown; deps: unknown[] }> = []
    let tree: any
    const api = {
      useState(init: unknown) {
        const i = stateIndex++
        if (!(i in states)) states[i] = init
        return [states[i], (value: any) => {
          states[i] = typeof value === 'function' ? value(states[i]) : value
          render()
        }]
      },
      useReducer(reducer: (value: any, action: any) => any, init: unknown) {
        const i = stateIndex++
        if (!(i in reducers)) reducers[i] = init
        return [reducers[i], (action: any) => {
          reducers[i] = reducer(reducers[i], action)
          render()
        }]
      },
      useEffect(fn: () => unknown, watch: unknown[]) { effects.push({ fn, deps: watch }) },
    }
    const render = () => {
      stateIndex = 0
      effects = []
      instance = api
      tree = root.type(root.props)
      depIndex = 0
      for (const effect of effects) {
        const i = depIndex++
        const previous = deps[i]
        const changed = !previous || previous.deps.length !== effect.deps.length
          || previous.deps.some((value: unknown, index: number) => !Object.is(value, effect.deps[index]))
        if (changed) {
          if (previous && typeof previous.cleanup === 'function') previous.cleanup()
          deps[i] = { deps: effect.deps, cleanup: effect.fn() }
        }
      }
      return tree
    }
    return { render, tree: () => tree }
  }

  const runtime = mount(panelElement)
  runtime.render()
  assert.ok(lastSource)
  lastSource.onmessage!({
    data: JSON.stringify({
      ok: true,
      value: { root: 'C:/repo', state: {
        requirements: [{ id: 'R01', text: 'One requirement', status: 'open' }],
        tasks: [],
        acceptance: null,
      } },
    }),
  })

  const findButton = (node: any, label: string): any => {
    if (!node) return null
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = findButton(child, label)
        if (found) return found
      }
      return null
    }
    if (node.type === 'button' && node.props && node.props.children === label) return node
    return findButton(node.props && node.props.children, label)
  }

  const view = runtime.tree()
  const start = findButton(view, 'Start Schopfloor')
  assert.ok(start, 'Start Schopfloor should be present in the non-empty state')
  assert.ok(findButton(view, 'Compact'))
  assert.ok(findButton(view, 'Blind acceptance'))
  assert.ok(findButton(view, 'Confirm done'))
  assert.ok(findButton(view, 'Cancel'))
  start.props.onClick()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(prompts.length, 1)
  assert.equal(prompts[0][0].length, 1)
  assert.equal(prompts[0][0][0].type, 'text')
  assert.equal(prompts[0][0][0].text, '/schopfloor')
  assert.equal(prompts[0][1], 'queue')
})

test('client exposes explicit parse, add-requirement and confirm-done controls', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /onInit: initManifest/)
  assert.match(source, /onAddRequirement: addRequirement/)
  assert.match(source, /onDone: confirmDone/)
  assert.match(source, /\/guardian\/api\/init/)
  assert.match(source, /\/guardian\/api\/requirement-done/)
  assert.match(source, /method: 'POST'/)
  assert.match(source, /pastePlaceholder/)
  assert.match(source, /t\.confirmDoneQuestion/)
  assert.match(source, /setConfirming\(r\.id\)/)
  assert.match(source, /t\.addRequirement/)
})

test('client exposes explicit blind-acceptance and cancel controls', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /onBlind: runBlindAcceptance/)
  assert.match(source, /onCancel: cancelRequirement/)
  assert.match(source, /\/guardian\/api\/blind-accept/)
  assert.match(source, /\/guardian\/api\/requirement-cancel/)
  assert.match(source, /t\.blind/)
  assert.match(source, /t\.cancelRequirement/)
  assert.match(source, /t\.confirmCancel/)
  assert.match(source, /setCancelling\(r\.id\)/)
})

test('client exposes the header quick-open action, shared SSE and tab auto-restore', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /conversation\.session\.header\.actions/)
  assert.match(source, /schopfloor-quick-open/)
  assert.match(source, /openTabIn\(sessionId, 'schopfloor'\)/)
  assert.match(source, /tabsIn\(/)
  assert.match(source, /autoOpened/)
  assert.match(source, /subscribeChannel\(session, setSnap\)/)
  assert.match(source, /subscribeChannel\(sessionId, setSnap\)/)
  assert.match(source, /width > 768px/)
  assert.match(source, /quickOpen/)
  assert.match(source, /working/)
  assert.match(source, /inject:\s*\['slots', 'sessions'\]/)
})

test('client header action opens the tab once, shares one SSE stream and shows activity', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let plugin: any
  let lastSource: any
  let sourceCount = 0
  let instance: any
  class FakeEventSource {
    onmessage: ((event: { data: string }) => void) | undefined
    constructor(public url: string) { sourceCount += 1; lastSource = this }
    close() {}
  }
  const React = {
    createElement(type: unknown, props: any, ...children: any[]) {
      return { type, props: { ...(props || {}), children: children.length <= 1 ? children[0] : children } }
    },
    useState(init: unknown) { return instance.useState(init) },
    useReducer(reducer: (value: any, action: any) => any, init: unknown) { return instance.useReducer(reducer, init) },
    useEffect(effect: () => unknown, deps: unknown[]) { instance.useEffect(effect, deps) },
  }
  const cloud = {
    window: {
      __ModuleLoader__: { load(definition: unknown) { plugin = definition } },
      matchMedia: () => ({ matches: true }),
    },
    navigator: { language: 'en' },
    EventSource: FakeEventSource,
  }
  runInNewContext(source, cloud)
  const mod = plugin.factory((name: string) => {
    if (name === 'react') return React
    throw new Error(`unexpected module: ${name}`)
  })
  let panelRender: ((props: Record<string, unknown>) => any) | undefined
  let headerRender: ((props: Record<string, unknown>) => any) | undefined
  const opened: Array<[string, string]> = []
  const focused: string[] = []
  const tabs: Array<{ id: string; kind: string; session: string }> = []
  const sidebarRight = {
    tabsIn(id: string) { return tabs.filter((tab) => tab.session === id) },
    openTabIn(id: string, kind: string) { opened.push([id, kind]); tabs.push({ id: 'tab-1', kind, session: id }) },
    focus(id: string) { focused.push(id) },
  }
  const ctx = {
    inject(names: string[], callback: (injected: { get(name: string): unknown }) => unknown) {
      const get = (name: string) => (name === 'sidebarRight' ? sidebarRight : { register: () => () => {} })
      callback({ get })
    },
    slots: {
      inject(_name: string, callback: () => unknown) { callback() },
      register(spec: { name: string }, renderer: (props: Record<string, unknown>) => any) {
        if (spec.name === 'sidebar.right.pane.tab') panelRender = renderer
        if (spec.name === 'conversation.session.header.actions') headerRender = renderer
        return () => {}
      },
    },
    sessions: { binding: () => undefined },
  }
  mod.apply(ctx)
  assert.ok(panelRender)
  assert.ok(headerRender)

  const mount = (root: any) => {
    let stateIndex = 0
    let depIndex = 0
    const states: any[] = []
    const reducers: any[] = []
    const deps: any[] = []
    let effects: Array<{ fn: () => unknown; deps: unknown[] }> = []
    let tree: any
    const api = {
      useState(init: unknown) {
        const i = stateIndex++
        if (!(i in states)) states[i] = init
        return [states[i], (value: any) => {
          states[i] = typeof value === 'function' ? value(states[i]) : value
          render()
        }]
      },
      useReducer(reducer: (value: any, action: any) => any, init: unknown) {
        const i = stateIndex++
        if (!(i in reducers)) reducers[i] = init
        return [reducers[i], (action: any) => {
          reducers[i] = reducer(reducers[i], action)
          render()
        }]
      },
      useEffect(fn: () => unknown, watch: unknown[]) { effects.push({ fn, deps: watch }) },
    }
    const render = () => {
      stateIndex = 0
      effects = []
      instance = api
      tree = root.type(root.props)
      depIndex = 0
      for (const effect of effects) {
        const i = depIndex++
        const previous = deps[i]
        const changed = !previous || previous.deps.length !== effect.deps.length
          || previous.deps.some((value: unknown, index: number) => !Object.is(value, effect.deps[index]))
        if (changed) {
          if (previous && typeof previous.cleanup === 'function') previous.cleanup()
          deps[i] = { deps: effect.deps, cleanup: effect.fn() }
        }
      }
      return tree
    }
    return { render, tree: () => tree }
  }

  const headerRuntime = mount({ type: headerRender, props: { sessionId: 'sess-42' } })
  headerRuntime.render()
  assert.deepEqual(opened, [['sess-42', 'schopfloor']])
  assert.equal(sourceCount, 1)
  let view = headerRuntime.tree()
  assert.equal(view.type, 'button')
  assert.equal(view.props.title, 'Open Schopfloor')
  assert.equal(view.props.children[1].props.children, 'Schopfloor')
  assert.equal(view.props.children[2], null)

  const panelRuntime = mount(panelRender!({ sessionId: 'sess-42' }))
  panelRuntime.render()
  assert.equal(sourceCount, 1)
  lastSource.onmessage!({
    data: JSON.stringify({
      ok: true,
      value: { root: 'C:/repo', state: {
        requirements: [{ id: 'R01', text: 'One requirement', status: 'in-progress' }],
        tasks: [],
        acceptance: null,
      } },
    }),
  })
  view = headerRuntime.tree()
  assert.equal(view.props.title, 'Schopfloor is working')
  assert.equal(view.props.children[2].type, 'span')
  view.props.onClick()
  assert.deepEqual(focused, ['tab-1'])
  assert.deepEqual(opened, [['sess-42', 'schopfloor']])
})
