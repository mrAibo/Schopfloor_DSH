import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

test('client passes sessionId from the slot props into the panel', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let plugin: any
  const react = {
    createElement(type: unknown, props: unknown) { return { type, props } },
  }
  const cloud = {
    window: { __ModuleLoader__: { load(definition: unknown) { plugin = definition } } },
    navigator: { language: 'en' },
  }
  runInNewContext(source, cloud)
  const mod = plugin.factory((name: string) => {
    if (name === 'react') return react
    throw new Error(`unexpected module: ${name}`)
  })
  let render: ((props: Record<string, unknown>) => any) | undefined
  const ctx = {
    inject(_names: string[], callback: (injected: { get(name: string): { register(definition: unknown): () => void } }) => unknown) {
      callback({ get: () => ({ register: () => () => {} }) })
    },
    slots: {
      inject(_name: string, callback: () => unknown) { callback() },
      register(_spec: unknown, renderer: (props: Record<string, unknown>) => any) {
        render = renderer
        return () => {}
      },
    },
  }
  mod.apply(ctx)
  assert.ok(render)
  const element = render!({
    sessionId: 'sess-42',
    useTabInfo: () => { throw new Error('the client must not read sessionId from tabInfo.tab') },
  })
  assert.equal(element.props.session, 'sess-42')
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
