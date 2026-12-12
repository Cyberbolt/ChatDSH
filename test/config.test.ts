import assert from 'node:assert/strict'
import test from 'node:test'
import { CONFIG_KEYS, DEFAULT_CONFIG, resolveConfig } from '../lib/config.js'

test('defaults apply when the row has no config', () => {
  assert.deepEqual(resolveConfig(undefined), { ...DEFAULT_CONFIG })
  assert.deepEqual(resolveConfig(null), { ...DEFAULT_CONFIG })
  assert.deepEqual(resolveConfig({}), { ...DEFAULT_CONFIG })
})

test('supplied values override one field at a time', () => {
  const resolved = resolveConfig({ feedTimeoutSeconds: 5 })
  assert.equal(resolved.feedTimeoutSeconds, 5)
  assert.equal(resolved.maxMemoryBytes, DEFAULT_CONFIG.maxMemoryBytes)
})

test('a fractional budget is accepted for seconds and rejected for counts', () => {
  assert.equal(resolveConfig({ requestTimeoutSeconds: 12.5 }).requestTimeoutSeconds, 12.5)
  assert.throws(() => resolveConfig({ maxProcesses: 2.5 }), /maxProcesses must be a positive integer/)
  assert.throws(() => resolveConfig({ maxOutputChars: 1000.5 }), /maxOutputChars must be a positive integer/)
})

test('an unknown key is reported with the accepted keys', () => {
  assert.throws(() => resolveConfig({ feedTimeoutSecond: 5 }), /unknown config key feedTimeoutSecond; accepted keys: /)
  for (const key of CONFIG_KEYS) assert.match(key, /^[a-zA-Z]+$/)
})

test('non-positive, non-numeric, and non-finite values are rejected', () => {
  for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '30', null, true]) {
    assert.throws(() => resolveConfig({ feedTimeoutSeconds: value }), /feedTimeoutSeconds must be a positive finite number/)
  }
})

test('the config object itself must be a mapping', () => {
  assert.throws(() => resolveConfig([]), /config must be a mapping/)
  assert.throws(() => resolveConfig('{}'), /config must be a mapping/)
})
