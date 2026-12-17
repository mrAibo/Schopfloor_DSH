import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('user-facing names are Schopfloor while legacy tool names and state file stay stable', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as {
    name: string
    files: string[]
  }
  assert.equal(pkg.name, 'dsh-schopfloor')
  assert.ok(pkg.files.includes('skills'))

  const skill = await readFile(new URL('../skills/schopfloor/SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /^name: schopfloor$/m)
  assert.match(skill, /^# Schopfloor$/m)
  assert.match(skill, /guardian_\* tools/)

  const client = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(client, /id: 'dsh-schopfloor'/)
  assert.match(client, /TAB_ID = 'dsh-schopfloor:panel'/)
  assert.match(client, /title: 'Schopfloor'/)
  assert.match(client, /kind: 'schopfloor'/)

  const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(patch, /- id: schopfloor\r?\n\s+name: 'dsh-schopfloor'/)
  assert.match(patch, /providerName: dsh-schopfloor/)
  assert.doesNotMatch(patch, /requirement-guardian/)
})
