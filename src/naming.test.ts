import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('user-facing names are Shopfloor while legacy tool names and state file stay stable', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as {
    name: string
    files: string[]
  }
  assert.equal(pkg.name, '@mraibo/dsh-shopfloor')
  assert.ok(pkg.files.includes('skills'))

  const skill = await readFile(new URL('../skills/shopfloor/SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /^name: shopfloor$/m)
  assert.match(skill, /^# Shopfloor$/m)
  assert.match(skill, /guardian_\* tools/)

  const client = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.ok(client.includes("id: '@mraibo/dsh-shopfloor'"))
  assert.ok(client.includes("TAB_ID = '@mraibo/dsh-shopfloor:panel'"))
  assert.ok(client.includes("title: 'Shopfloor'"))
  assert.ok(client.includes("kind: 'shopfloor'"))

  const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.ok(patch.includes('- id: shopfloor'))
  assert.ok(patch.includes("name: '@mraibo/dsh-shopfloor'"))
  assert.ok(patch.includes('providerName: @mraibo/dsh-shopfloor'))
  assert.ok(patch.includes('id: shopfloor-auditor'))
  assert.ok(patch.includes("name: '@mraibo/dsh-shopfloor/auditor'"))
  assert.doesNotMatch(patch, /requirement-guardian/)

  const index = await readFile(new URL('./index.js', import.meta.url), 'utf8')
  assert.ok(index.includes("export const name = '@mraibo/dsh-shopfloor'"))
})
