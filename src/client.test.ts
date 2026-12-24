import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

/** Loads client.js with a minimal React and returns helpers to render the tab and the header action. */
async function loadClient() {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let plugin: any
  let instance: any
  const env = {
    streams: [] as any[], prompts: [] as any[], calls: [] as Array<{ url: string; body: any }>,
    opened: [] as Array<[string, string]>, focused: [] as string[],
    /** Answer of the next POST; tests replace it to simulate failures or a slow request. */
    respond: async (_url: string): Promise<any> => ({ ok: true, json: async () => ({ ok: true, value: {} }) }),
  }
  const React = {
    createElement(type: unknown, props: any, ...children: any[]) {
      return { type, props: { ...(props || {}), children: children.length <= 1 ? children[0] : children } }
    },
    useState: (init: unknown) => instance.useState(init),
    useReducer: (reducer: any, init: unknown) => instance.useReducer(reducer, init),
    useEffect: (effect: () => unknown, deps: unknown[]) => instance.useEffect(effect, deps),
  }
  runInNewContext(source, {
    window: {
      __ModuleLoader__: { load(definition: unknown) { plugin = definition } },
      matchMedia: () => ({ matches: true }),
    },
    navigator: { language: 'en' },
    EventSource: class {
      onmessage: unknown
      constructor(public url: string) { env.streams.push(this) }
      close() {}
    },
    fetch: async (url: string, init: any) => {
      env.calls.push({ url, body: JSON.parse(init.body) })
      return env.respond(url)
    },
    // A running task schedules a one-second clock tick; it must not keep the test process alive.
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms).unref(),
    clearTimeout,
  })
  const slots: Record<string, (props: Record<string, unknown>) => any> = {}
  const tabs: Array<{ id: string; kind: string; session: string }> = []
  const sidebarRight = {
    tabsIn: (id: string) => tabs.filter((tab) => tab.session === id),
    openTabIn(id: string, kind: string) { env.opened.push([id, kind]); tabs.push({ id: 'tab-1', kind, session: id }) },
    focus(id: string) { env.focused.push(id) },
  }
  plugin.factory(() => React).apply({
    inject(_names: string[], callback: (injected: { get(name: string): unknown }) => unknown) {
      callback({ get: (name) => (name === 'sidebarRight' ? sidebarRight : { register: () => () => {} }) })
    },
    slots: {
      inject(_name: string, callback: () => unknown) { callback() },
      register(spec: { name: string }, renderer: (props: Record<string, unknown>) => any) {
        slots[spec.name] = renderer
        return () => {}
      },
    },
    sessions: {
      binding: () => ({ session: { prompt: async (...args: any[]) => { env.prompts.push(args); return { ok: true } } } }),
    },
  })

  const mount = (root: any) => {
    let index = 0
    const states: any[] = []
    const deps: any[] = []
    let effects: Array<{ fn: () => unknown; deps: unknown[] }> = []
    let tree: any
    const slot = (init: unknown, next: (current: any, action: any) => any) => {
      const i = index++
      if (!(i in states)) states[i] = init
      return [states[i], (action: any) => { states[i] = next(states[i], action); render() }]
    }
    const api = {
      useState: (init: unknown) => slot(init, (current, value) => (typeof value === 'function' ? value(current) : value)),
      useReducer: (reducer: (value: any, action: any) => any, init: unknown) => slot(init, reducer),
      useEffect(fn: () => unknown, watch: unknown[]) { effects.push({ fn, deps: watch }) },
    }
    const render = () => {
      index = 0
      effects = []
      instance = api
      tree = root.type(root.props)
      effects.forEach((effect, i) => {
        const previous = deps[i]
        if (previous && previous.deps.every((value: unknown, n: number) => Object.is(value, effect.deps[n]))) return
        if (previous && typeof previous.cleanup === 'function') previous.cleanup()
        deps[i] = { deps: effect.deps }
        deps[i].cleanup = effect.fn()
      })
    }
    render()
    const nodes = (node: any): any[] => {
      if (node === null || node === undefined || typeof node === 'boolean') return []
      if (Array.isArray(node)) return node.flatMap(nodes)
      return typeof node === 'object' ? [node, ...nodes(node.props.children)] : [node]
    }
    const text = (node: any = tree) => nodes(node).filter((n) => typeof n !== 'object').join('|')
    const buttons = (label: string) => nodes(tree).filter((n) => n.type === 'button' && text(n).split('|').includes(label))
    return {
      tree: () => tree,
      text,
      all: (type: string) => nodes(tree).filter((n) => n.type === type),
      has: (label: string) => buttons(label).length > 0,
      button: (label: string) => buttons(label)[0],
      async click(label: string) {
        const target = buttons(label)[0]
        assert.ok(target, `button "${label}" is not shown in: ${text()}`)
        assert.notEqual(target.props.disabled, true, `button "${label}" is disabled`)
        target.props.onClick()
        await new Promise((resolve) => setImmediate(resolve))
      },
    }
  }
  const emit = (body: unknown) => env.streams.at(-1).onmessage({ data: JSON.stringify(body) })
  return Object.assign(env, {
    panel: () => mount(slots['sidebar.right.pane.tab']!({ sessionId: 'sess-42' })),
    header: () => mount({ type: slots['conversation.session.header.actions'], props: { sessionId: 'sess-42' } }),
    emit,
    show: (state: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => emit({
      ok: true, value: { root: 'C:/repo', state: state && { tasks: [], acceptance: null, ...state }, ...extra },
    }),
  })
}

const req = (id: string, status: string) => ({ id, text: `Text of ${id}`, status })
const task = (id: string, status: string, requirementIds: string[]) => ({
  id, title: `Title of ${id}`, description: `Details of ${id}`, status, requirementIds,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
})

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
  await element.props.onStopBlind('sess-42')
  assert.deepEqual(calls.map((call) => call.url), [
    '/guardian/api/init', '/guardian/api/requirement', '/guardian/api/requirement-done',
    '/guardian/api/blind-accept', '/guardian/api/requirement-cancel', '/guardian/api/blind-accept-stop',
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

test('client streams via SSE and uses theme tokens', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /\/guardian\/api\/events/)
  assert.doesNotMatch(source, /\/guardian\/api\/state/)
  assert.doesNotMatch(source, /\bsetInterval\b/)
  assert.match(source, /__DSH_TRANSPORT__/)
  assert.doesNotMatch(source, /borderColor:/)
  assert.match(source, /EventSource/)
  assert.match(source, /width > 768px/)
  assert.match(source, /var\(--dsw-alias-/)
  // DSH defines no such token; text that used it silently kept the normal colour.
  assert.doesNotMatch(source, /--dsw-alias-label-error/)
  assert.doesNotMatch(source, /#[0-9a-f]{3,8}\b/i)
  assert.doesNotMatch(source, /rgba?\(/)
})

test('client continues the work with one button once requirements exist', async () => {
  const client = await loadClient()
  const panel = client.panel()
  client.show({ requirements: [req('R01', 'open')] })
  assert.ok(!panel.has('Start Schopfloor'))
  await panel.click('Continue')
  assert.equal(client.prompts.length, 1)
  assert.equal(client.prompts[0][0][0].type, 'text')
  assert.equal(client.prompts[0][0][0].text, '/schopfloor')
  assert.equal(client.prompts[0][1], 'queue')
})

test('client highlights continue while work remains and the review once everything is done', async () => {
  const client = await loadClient()
  const panel = client.panel()
  const strong = (label: string) => panel.button(label).props.className.includes('sf-primary')
  client.show({ requirements: [req('R01', 'done'), req('R02', 'open')] })
  assert.deepEqual([strong('Continue'), strong('Blind acceptance')], [true, false])
  client.show({ requirements: [req('R01', 'done'), req('R02', 'cancelled')] })
  assert.deepEqual([strong('Continue'), strong('Blind acceptance')], [false, true])
})

test('client progress leaves cancelled requirements out of the total', async () => {
  const client = await loadClient()
  const panel = client.panel()
  client.show({ requirements: [req('R01', 'done'), req('R02', 'done'), req('R03', 'cancelled')] })
  assert.match(panel.text(), /^2 of 2 done\|100%\|done: 2\|cancelled: 1\|/)
  client.show({ requirements: [req('R01', 'cancelled')] })
  assert.match(panel.text(), /^0 of 0 done\|0%\|cancelled: 1\|/)
})

test('client labels are complete in every language', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const labels = runInNewContext(`(${source.split('const T = ')[1]!.split('const STATUS_COLOR')[0]})`)
  assert.deepEqual(Object.keys(labels).sort(), ['de', 'en', 'ru', 'zh'])
  for (const [language, own] of Object.entries<Record<string, unknown>>(labels)) {
    assert.deepEqual(Object.keys(own).sort(), Object.keys(labels.en).sort(), language)
  }
})

test('client names the next step for every state', async () => {
  const client = await loadClient()
  const panel = client.panel()
  const at = '2026-01-02T00:00:00.000Z'
  const finished = { ...req('R01', 'done'), updatedAt: '2026-01-01T00:00:00.000Z' }
  const primary = () => ['Continue', 'Blind acceptance'].filter((label) => panel.button(label)?.props.className.includes('sf-primary'))
  client.show({ requirements: [req('R01', 'open')], tasks: [task('T01', 'running', ['R01'])] })
  assert.match(panel.text(), /The agent is working/)
  assert.deepEqual(primary(), [])
  client.show({ requirements: [req('R01', 'cancelled')] })
  assert.match(panel.text(), /No active requirements/)
  assert.deepEqual(primary(), [])
  client.show({ requirements: [finished], acceptance: { at, report: 'No mismatches' } })
  assert.match(panel.text(), /Finished and checked/)
  assert.deepEqual(primary(), [])
  client.show({ requirements: [finished], acceptance: { at, report: '- Missing export' } })
  assert.match(panel.text(), /The review found mismatches/)
  assert.deepEqual(primary(), ['Blind acceptance'])
  client.show({ requirements: [{ ...finished, updatedAt: '2026-01-03T00:00:00.000Z' }], acceptance: { at, report: 'No mismatches' } })
  assert.match(panel.text(), /have it checked/, 'a review older than the last change does not count')
})

test('client shows row actions only in an expanded row and asks one question at a time', async () => {
  const client = await loadClient()
  const panel = client.panel()
  client.show({ requirements: [req('R01', 'open'), req('R02', 'open'), req('R03', 'done')] })
  assert.ok(!panel.has('Confirm done') && !panel.has('Cancel requirement'))
  await panel.click('R03')
  assert.ok(!panel.has('Cancel requirement'), 'a finished requirement has no actions')
  await panel.click('R01')
  await panel.click('Cancel requirement')
  assert.ok(panel.has('Keep it') && !panel.has('Confirm done'))
  await panel.click('R02')
  await panel.click('Confirm done')
  assert.ok(panel.has('Not yet') && !panel.has('Keep it'))
  assert.equal(client.calls.length, 0, 'nothing is sent before the answer')
  await panel.click('Confirm')
  assert.deepEqual(client.calls, [{ url: '/guardian/api/requirement-done', body: { session: 'sess-42', id: 'R02' } }])
  assert.ok(!panel.has('Not yet'))
})

test('client shows a requirement text once in the detailed view', async () => {
  const client = await loadClient()
  const panel = client.panel()
  client.show({ requirements: [req('R01', 'open')] })
  await panel.click('Detailed')
  assert.equal(panel.text().split('Text of R01').length, 2)
  assert.ok(panel.has('Confirm done'))
})

test('client marks an in-progress requirement whose last task failed', async () => {
  const client = await loadClient()
  const panel = client.panel()
  const requirements = [req('R01', 'in-progress')]
  client.show({ requirements, tasks: [task('T01', 'failed', ['R01'])] })
  assert.match(panel.text(), /needs attention: T01 failed/)
  client.show({ requirements, tasks: [task('T01', 'failed', ['R01']), task('T02', 'running', ['R01'])] })
  assert.doesNotMatch(panel.text(), /needs attention/)
  client.show({ requirements, tasks: [task('T01', 'failed', ['R01']), task('T02', 'done', ['R01'])] })
  assert.doesNotMatch(panel.text(), /needs attention/)
})

test('client tells a clean review, reported mismatches and a failed review apart', async () => {
  const client = await loadClient()
  const panel = client.panel()
  const verdict = (acceptance: Record<string, unknown>) => {
    client.show({ requirements: [req('R01', 'done')], acceptance: { at: '2026-01-01T00:00:00.000Z', ...acceptance } })
    return ['Everything matches', 'Mismatches found', 'The review did not finish'].filter((label) => panel.text().includes(label))
  }
  assert.deepEqual(verdict({ report: 'No mismatches found.' }), ['Everything matches'])
  assert.deepEqual(verdict({ report: 'No mismatches' }), ['Everything matches'])
  assert.deepEqual(verdict({ report: '- Requirement 1 is missing' }), ['Mismatches found'])
  assert.deepEqual(verdict({ report: 'No mismatches in login, but the export is missing' }), ['Mismatches found'])
  assert.deepEqual(verdict({ report: 'Acceptance review failed: 429 RATE_LIMIT' }), ['The review did not finish'])
  assert.deepEqual(verdict({ report: 'No output returned by acceptance reviewer.' }), ['The review did not finish'])
  assert.deepEqual(verdict({ report: 'cut off', attempts: [{ classification: 'transient' }] }), ['The review did not finish'])
  assert.deepEqual(verdict({
    report: 'Deterministic evidence check: FAILED (1 failure(s)).', evidence: { ok: false, failures: [{ taskId: 'T01', message: 'missing' }] },
  }), ['Mismatches found'])
})

test('client reports a damaged state file instead of offering an empty form, then recovers', async () => {
  const client = await loadClient()
  const panel = client.panel()
  client.emit({ ok: false, error: { code: 'STATE_CORRUPT', message: 'State file is not valid JSON: C:/repo/.dsh/guardian-state.json' } })
  assert.match(panel.text(), /The saved requirements cannot be read/)
  assert.match(panel.text(), /guardian-state\.json/)
  assert.equal(panel.all('textarea').length, 0)
  client.show(null)
  assert.match(panel.text(), /No requirements yet/)
  assert.equal(panel.all('textarea').length, 1)
})

test('client replaces the review button with a stop button while a review runs', async () => {
  const client = await loadClient()
  const panel = client.panel()
  const state = { requirements: [req('R01', 'done')] }
  client.show(state, { acceptanceRunning: true })
  assert.ok(!panel.has('Blind acceptance'))
  await panel.click('Stop review')
  assert.equal(client.calls[0]!.url, '/guardian/api/blind-accept-stop')
  client.show(state)
  client.respond = async () => ({ ok: false, json: async () => ({ ok: false, error: { code: 'ACCEPTANCE_STOPPED', message: 'stopped' } }) })
  await panel.click('Blind acceptance')
  assert.ok(!panel.text().includes('stopped'), 'a stopped review is not an error')
  client.respond = async () => ({ ok: false, json: async () => ({ ok: false, error: { code: 'agent-unavailable', message: 'needs a live agent' } }) })
  await panel.click('Blind acceptance')
  assert.match(panel.text(), /needs a live agent/)
})

test('client opens the tab by itself only for unfinished requirements, once, over one shared stream', async () => {
  const client = await loadClient()
  const header = client.header()
  client.show(null)
  client.show({ requirements: [req('R01', 'done'), req('R02', 'cancelled')] })
  assert.deepEqual(client.opened, [])
  client.show({ requirements: [req('R01', 'open')] })
  assert.deepEqual(client.opened, [['sess-42', 'schopfloor']])
  client.panel()
  assert.equal(client.streams.length, 1)
  client.show({ requirements: [req('R01', 'done')] })
  client.show({ requirements: [req('R01', 'open')] })
  assert.equal(client.opened.length, 1)
  await header.click('Schopfloor')
  assert.deepEqual(client.focused, ['tab-1'])
})

test('client header shows activity only while a task or a review runs', async () => {
  const client = await loadClient()
  const header = client.header()
  const title = () => header.tree().props.title
  client.show({ requirements: [req('R01', 'in-progress')], tasks: [task('T01', 'failed', ['R01'])] })
  assert.equal(title(), 'Open Schopfloor')
  client.show({ requirements: [req('R01', 'in-progress')], tasks: [task('T01', 'running', ['R01'])] })
  assert.equal(title(), 'Schopfloor is working')
  client.show({ requirements: [req('R01', 'done')] }, { acceptanceRunning: true })
  assert.equal(title(), 'Schopfloor is working')
})
