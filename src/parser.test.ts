import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatId, parseRequirements } from './parser.js'

test('numbered list with "." and ")"', () => {
  assert.deepEqual(parseRequirements('1. Alpha\n2) Beta\n10. Gamma'), ['Alpha', 'Beta', 'Gamma'])
})
test('bullet lists with "-" and "*"', () => {
  assert.deepEqual(parseRequirements('- One\n* Two\n  - Three'), ['One', 'Two', 'Three'])
})
test('multi-line item keeps continuation lines', () => {
  assert.deepEqual(parseRequirements('1. First line\n   second line\n2. Next'), ['First line second line', 'Next'])
})
test('free text splits per sentence and per line', () => {
  assert.deepEqual(parseRequirements('Make it fast. Make it small!\n\nAdd tests'), ['Make it fast.', 'Make it small!', 'Add tests'])
})
test('empty and blank text give []', () => {
  assert.deepEqual(parseRequirements(''), [])
  assert.deepEqual(parseRequirements(' \n\t\n'), [])
})
test('a dash inside text is not a bullet', () => {
  assert.deepEqual(parseRequirements('Use well-known libs'), ['Use well-known libs'])
})
test('formatId pads to two digits', () => {
  assert.equal(formatId('R', 1), 'R01')
  assert.equal(formatId('T', 12), 'T12')
  assert.equal(formatId('R', 100), 'R100')
})
