import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as vm from 'node:vm'

test('client passes sessionId from the standard slot props into the panel', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let definition: any
  const react = { createElement(type: unknown, props: unknown) { return { type, props } } }
  const sandbox: any = {
    window: { __ModuleLoader__: { load(value: unknown) { definition = value } } },
    navigator: { language: 'en' },
  }
  vm.runInNewContext(source, sandbox)
  const plugin = definition.factory((name: string) => {
    if (name === 'react') return react
    throw new Error(`unexpected require: ${name}`)
  })
  let render: ((props: any) => any) | undefined
  const ctx: any = {
    inject(_names: string[], callback: (inj: any) => void) {
      callback({ get: () => ({ register: () => () => {} }) })
    },
    slots: {
      inject(_name: string, callback: () => void) { callback() },
      register(_spec: unknown, renderer: (props: any) => any) { render = renderer; return () => {} },
    },
  }
  plugin.apply(ctx)
  assert.ok(render)
  let tabInfoCalls = 0
  const element = render!({
    sessionId: 'sess-42',
    useTabInfo: () => { tabInfoCalls += 1; return { tab: { sessionId: 'wrong' } } },
  })
  assert.equal(element.props.sessionId, 'sess-42')
  assert.equal(tabInfoCalls, 0)
})
