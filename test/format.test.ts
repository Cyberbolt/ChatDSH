import assert from 'node:assert/strict'
import test from 'node:test'
import { renderPythonValue, truncateText } from '../lib/format.js'

/**
 * Build a list value the way the binding returns one.
 * @param items - list elements.
 * @returns the list.
 */
function list(...items: unknown[]): unknown[] {
  return items
}

/**
 * Build a tuple value the way the binding returns one.
 * @param items - tuple elements.
 * @returns the array carrying the tuple tag.
 */
function tuple(...items: unknown[]): unknown[] {
  const value = [...items]
  Object.defineProperty(value, '__tuple__', { value: true, enumerable: false })
  return value
}

test('primitives render the way Python prints them', () => {
  assert.equal(renderPythonValue(42), '42')
  assert.equal(renderPythonValue(-0), '-0.0')
  assert.equal(renderPythonValue(1.5), '1.5')
  assert.equal(renderPythonValue(Number.NaN), 'nan')
  assert.equal(renderPythonValue(Number.POSITIVE_INFINITY), 'inf')
  assert.equal(renderPythonValue(2n ** 70n), String(2n ** 70n))
  assert.equal(renderPythonValue(true), 'True')
  assert.equal(renderPythonValue(false), 'False')
  assert.equal(renderPythonValue('hello'), 'hello')
})

test('None prints nothing, matching a REPL', () => {
  assert.equal(renderPythonValue(null), undefined)
  assert.equal(renderPythonValue(undefined), undefined)
})

test('containers render with Python brackets', () => {
  assert.equal(renderPythonValue(list(1, 2, 'x')), "[1, 2, 'x']")
  assert.equal(renderPythonValue(tuple(1, 2)), '(1, 2)')
  assert.equal(renderPythonValue(tuple(1)), '(1,)')
  assert.equal(renderPythonValue(new Map<string, unknown>([['a', 1], ['b', list(2)]])), "{'a': 1, 'b': [2]}")
  assert.equal(renderPythonValue(new Set(['a', 'b'])), "{'a', 'b'}")
  assert.equal(renderPythonValue(new Set()), 'set()')
})

test('bytes render as a bytes literal', () => {
  assert.equal(renderPythonValue(Buffer.from('hi\n')), "b'hi\\n'")
  assert.equal(renderPythonValue(Buffer.from([0x00, 0x41])), "b'\\x00A'")
})

test('tagged markers render their Python form', () => {
  assert.equal(renderPythonValue({ __monty_type__: 'Decimal', value: '1.20' }), "Decimal('1.20')")
  assert.equal(
    renderPythonValue({
      __monty_type__: 'DateTime',
      year: 2026,
      month: 12,
      day: 12,
      hour: 9,
      minute: 5,
      second: 3,
      microsecond: 120000,
    }),
    '2026-12-12 09:05:03.12',
  )
  assert.equal(renderPythonValue({ __monty_type__: 'Complex', real: 1, imag: 2 }), '(1+2j)')
  assert.equal(
    renderPythonValue({ __monty_type__: 'Exception', excType: 'ValueError', message: 'bad' }),
    'ValueError: bad',
  )
  assert.equal(renderPythonValue({ __monty_type__: 'Module', name: 'json' }), '<module>')
})

test('deep nesting stops at an ellipsis instead of recursing forever', () => {
  let value: unknown = list(1)
  for (let depth = 0; depth < 20; depth += 1) value = list(value)
  assert.match(String(renderPythonValue(value)), /…/)
})

test('truncation reports how much was dropped', () => {
  assert.equal(truncateText('abcdef', 3), 'abc\n… [truncated 3 characters]')
  assert.equal(truncateText('abcdef', 10), 'abcdef')
  assert.equal(truncateText('abcdef', 0), 'abcdef')
  assert.match(String(renderPythonValue('x'.repeat(50), 10)), /^x{10}\n… \[truncated 40 characters\]$/)
})
