import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const FORBIDDEN_TOP_LEVEL = ['repo', 'npm', 'author', 'license']
const ALLOWED_DESCRIPTION_KEYS = ['en', 'zh']

function unquoteScalar(rawValue: string, field: string): string {
  const value = rawValue.trim()
  assert.ok(value.length > 0, `${field} must not be empty`)
  assert.doesNotMatch(value, /^[>|]/, `${field} must be a single-line scalar, not a block scalar`)
  if (value.startsWith('"') || value.startsWith("'")) {
    const quote = value[0]!
    assert.ok(value.endsWith(quote), `${field} has an unterminated quote`)
    return value.slice(1, -1)
  }
  return value
}

function assertQuotedWhenNeeded(rawValue: string, text: string, field: string): void {
  if (text.includes(': ')) {
    const value = rawValue.trim()
    assert.ok(
      (value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")),
      `${field} must be quoted because it contains ": "`,
    )
  }
}

test('awesome-dsh-plugin-entry.yml follows the upstream catalog schema', async () => {
  const raw = (await readFile(new URL('../awesome-dsh-plugin-entry.yml', import.meta.url), 'utf8')).replace(/\r\n/g, '\n')
  assert.doesNotMatch(raw, /^\s*#/m, 'comments are not allowed')
  assert.doesNotMatch(raw, /\t/, 'tabs are not allowed in YAML indentation')

  const top = new Map<string, string>()
  const description = new Map<string, string>()
  let inDescription = false

  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue
    if (line.startsWith('  ')) {
      assert.ok(inDescription, `unexpected indented line: ${line}`)
      const match = /^  ([a-z]+): (.+)$/.exec(line)
      assert.ok(match, `invalid description line: ${line}`)
      const [, key, value] = match
      assert.ok(!description.has(key!), `duplicate description.${key}`)
      description.set(key!, value!)
      continue
    }
    assert.ok(!line.startsWith(' '), `invalid indentation: ${line}`)
    const match = /^([a-z]+):(?: (.*))?$/.exec(line)
    assert.ok(match, `unexpected line: ${line}`)
    const [, key, value = ''] = match
    assert.ok(!top.has(key!), `duplicate top-level key: ${key}`)
    top.set(key!, value)
    inDescription = key === 'description'
    if (inDescription) assert.equal(value, '', 'description must be a mapping block')
  }

  for (const field of FORBIDDEN_TOP_LEVEL) {
    assert.ok(!top.has(field), `forbidden field: ${field}`)
  }
  assert.deepEqual([...top.keys()].sort(), ['category', 'description', 'name', 'url'])

  assert.equal(unquoteScalar(top.get('url')!, 'url'), 'https://github.com/mrAibo/Schopfloor_DSH')
  assert.equal(unquoteScalar(top.get('name')!, 'name'), 'mrAibo/Schopfloor_DSH')
  assert.equal(unquoteScalar(top.get('category')!, 'category'), 'workflow')

  for (const key of description.keys()) {
    assert.ok(ALLOWED_DESCRIPTION_KEYS.includes(key), `unexpected description.${key}`)
  }
  const enRaw = description.get('en')
  assert.ok(enRaw, 'missing description.en')
  const en = unquoteScalar(enRaw, 'description.en')
  assertQuotedWhenNeeded(enRaw, en, 'description.en')
  assert.ok(en.endsWith('.'), 'description.en must end with a period')
  assert.ok(!en.endsWith('..'), 'description.en must end with a single period')

  const zhRaw = description.get('zh')
  if (zhRaw !== undefined) {
    const zh = unquoteScalar(zhRaw, 'description.zh')
    assertQuotedWhenNeeded(zhRaw, zh, 'description.zh')
    assert.ok(zh.endsWith('。'), 'description.zh must end with a Chinese full stop')
  }
})
