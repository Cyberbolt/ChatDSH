import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { DEFAULT_CONFIG, type InterpreterConfig } from '../lib/config.js'
import { createInterpreter } from '../lib/interpreter.js'

/** One listener registered on the fake context. */
type Listener = (payload: unknown) => void

/** A fake context plus the handles a test needs. */
interface TestContext {
  readonly ctx: Context
  readonly warnings: string[]
  emit(event: string, payload: unknown): void
}

/**
 * Build a minimal Cordis-like context: listeners, effects, and a logger.
 * @returns the context plus helpers to emit events and count warnings.
 */
function createContext(): TestContext {
  const listeners = new Map<string, Listener[]>()
  const warnings: string[] = []
  const logger = {
    debug(): void {},
    info(): void {},
    warn(message: string): void { warnings.push(String(message)) },
    error(): void {},
  }
  const ctx = {
    logger,
    on(event: string, listener: Listener): () => boolean {
      const registered = listeners.get(event) ?? []
      registered.push(listener)
      listeners.set(event, registered)
      return () => {
        const list = listeners.get(event) ?? []
        const index = list.indexOf(listener)
        if (index >= 0) list.splice(index, 1)
        return true
      }
    },
    effect(factory: () => (() => void) | undefined): () => Promise<void> {
      const dispose = factory()
      return async () => { dispose?.() }
    },
  }
  return {
    ctx: ctx as unknown as Context,
    warnings,
    emit(event, payload) {
      for (const listener of [...(listeners.get(event) ?? [])]) listener(payload)
    },
  }
}

/**
 * Every interpreter temp directory currently on disk.
 * @returns the directory names.
 */
function sessionDirs(): string[] {
  return readdirSync(tmpdir()).filter(name => name.startsWith('chatdsh-'))
}

/** Config with a short session budget so the suite stays fast. */
const FAST: InterpreterConfig = Object.freeze({ ...DEFAULT_CONFIG, feedTimeoutSeconds: 5 })

/**
 * Wait for a condition, polling briefly.
 * @param predicate - condition to await.
 * @param timeoutMs - longest wait.
 */
async function eventually(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('condition was not reached in time')
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}

test('an interpreter session keeps state, files, and output', async t => {
  const { ctx } = createContext()
  const interpreter = createInterpreter(ctx, FAST)
  t.after(() => interpreter.dispose())
  const before = sessionDirs()

  const first = await interpreter.run('session-a', 'x = 21\nprint("hello")\nx * 2')
  assert.match(first.text, /hello/)
  assert.match(first.text, /\[result\] 42/)
  assert.equal(sessionDirs().length, before.length + 1)

  const second = await interpreter.run('session-a', 'x + 1')
  assert.equal(second.text, '[result] 22')

  const third = await interpreter.run('session-a', "open('/work/a.txt', 'w').write('ok')\nopen('/work/a.txt').read()")
  assert.equal(third.text, '[result] ok')
  const created = sessionDirs().find(name => !before.includes(name))
  assert.notEqual(created, undefined)
  assert.equal(existsSync(join(tmpdir(), String(created), 'a.txt')), true)
})

test('a second session gets its own interpreter and directory', async t => {
  const { ctx } = createContext()
  const interpreter = createInterpreter(ctx, FAST)
  t.after(() => interpreter.dispose())
  const before = sessionDirs().length

  await interpreter.run('session-1', 'x = 1')
  await interpreter.run('session-2', 'y = 2')
  assert.equal(sessionDirs().length, before + 2)

  await assert.rejects(() => interpreter.run('session-2', 'x'), /NameError/)
})

test('Python failures return a traceback and keep the session usable', async t => {
  const { ctx } = createContext()
  const interpreter = createInterpreter(ctx, FAST)
  t.after(() => interpreter.dispose())
  await interpreter.run('session-errors', 'kept = 7')

  await assert.rejects(
    () => interpreter.run('session-errors', '1/0'),
    /Python raised an exception:[\s\S]*ZeroDivisionError/,
  )
  await assert.rejects(
    () => interpreter.run('session-errors', 'def ('),
    /Python syntax error/,
  )
  const after = await interpreter.run('session-errors', 'kept')
  assert.equal(after.text, '[result] 7')
})

test('a type error is reported before the snippet runs and keeps the session', async t => {
  const { ctx } = createContext()
  const interpreter = createInterpreter(ctx, FAST)
  t.after(() => interpreter.dispose())
  await interpreter.run('session-typed', 'kept = 1')

  await assert.rejects(
    () => interpreter.run('session-typed', 'def f(value: int) -> str:\n    return value\nf(1)'),
    /Type check failed, so the snippet did not run:[\s\S]*invalid-return-type/,
  )
  const after = await interpreter.run('session-typed', 'kept')
  assert.equal(after.text, '[result] 1')
})

test('names created by exec stay reachable in later calls', async t => {
  const { ctx } = createContext()
  const interpreter = createInterpreter(ctx, FAST)
  t.after(() => interpreter.dispose())

  await interpreter.run('session-dynamic', 'exec("def double(x):\\n    return x * 2")')
  const result = await interpreter.run('session-dynamic', 'double(21)')
  assert.equal(result.text, '[result] 42')
})

test('attributes assigned outside __init__ stay usable', async t => {
  const { ctx } = createContext()
  const interpreter = createInterpreter(ctx, FAST)
  t.after(() => interpreter.dispose())

  const result = await interpreter.run('session-attrs', 'class C:\n    pass\nc = C()\nc.v = 8\nc.v')
  assert.equal(result.text, '[result] 8')
})

test('a snippet only the checker cannot resolve still runs', async t => {
  const { ctx } = createContext()
  const interpreter = createInterpreter(ctx, FAST)
  t.after(() => interpreter.dispose())

  // Valid Python that Monty's stubs reject: the fallback re-runs it unchecked.
  const result = await interpreter.run(
    'session-future',
    'from __future__ import annotations\ndef f(x: int) -> int:\n    return x\nf(2)',
  )
  assert.equal(result.text, '[result] 2')
})

test('an unavailable module is reported as a Python import failure', async t => {
  const { ctx } = createContext()
  const interpreter = createInterpreter(ctx, FAST)
  t.after(() => interpreter.dispose())

  await assert.rejects(
    () => interpreter.run('session-import', 'import enum'),
    /ModuleNotFoundError[\s\S]*enum/,
  )
})

test('a parser limitation names the construct and says nothing ran', async t => {
  const { ctx } = createContext()
  const interpreter = createInterpreter(ctx, FAST)
  t.after(() => interpreter.dispose())

  await assert.rejects(
    () => interpreter.run('session-parser', 'def gen():\n    yield 1'),
    /Monty, the Python subset this tool runs, does not support yield expressions; nothing was executed/,
  )
})

test('a warning-level diagnostic does not stop a snippet', async t => {
  const { ctx } = createContext()
  const interpreter = createInterpreter(ctx, FAST)
  t.after(() => interpreter.dispose())

  // ty warns about the unused directive; warnings must never block code.
  const result = await interpreter.run('session-warning', 'x = 1  # type: ignore\nx')
  assert.equal(result.text, '[result] 1')
})

test('a decorator the parser rejects reports the limitation', async t => {
  const { ctx } = createContext()
  const interpreter = createInterpreter(ctx, FAST)
  t.after(() => interpreter.dispose())

  await assert.rejects(
    () => interpreter.run('session-decorator', 'class C:\n    @classmethod\n    def make(cls):\n        return cls()\nC.make()'),
    /does not support method decorators \(classmethod\/staticmethod\/property\)/,
  )
})

test('output beyond the cap is truncated and reported', async t => {
  const { ctx } = createContext()
  const interpreter = createInterpreter(ctx, { ...FAST, maxOutputChars: 50 })
  t.after(() => interpreter.dispose())

  const result = await interpreter.run('session-output', 'print("x" * 500)')
  assert.match(result.text, /\[output truncated\]/)
  assert.ok(result.text.length < 120)
})

test('a run that exceeds the execution budget is stopped and says so', async t => {
  const { ctx } = createContext()
  const interpreter = createInterpreter(ctx, { ...FAST, feedTimeoutSeconds: 1 })
  t.after(() => interpreter.dispose())
  await interpreter.run('session-slow', 'kept = 1')

  const started = Date.now()
  await assert.rejects(
    () => interpreter.run('session-slow', 'while True:\n    pass'),
    /execution limit/,
  )
  assert.ok(Date.now() - started < 15_000, 'the execution budget must stop the call')
  const after = await interpreter.run('session-slow', 'kept')
  assert.equal(after.text, '[result] 1')
})

test('calls of one session are serialized', async t => {
  const { ctx } = createContext()
  const interpreter = createInterpreter(ctx, FAST)
  t.after(() => interpreter.dispose())
  await interpreter.run('session-serial', 'x = 0')

  const results = await Promise.all([
    interpreter.run('session-serial', 'x = x + 1\nx'),
    interpreter.run('session-serial', 'x = x + 1\nx'),
    interpreter.run('session-serial', 'x'),
  ])
  assert.deepEqual(results.map(result => result.text), ['[result] 1', '[result] 2', '[result] 2'])
})

test('a disposed session releases its worker, mount, and directory', async t => {
  const { ctx, emit } = createContext()
  const interpreter = createInterpreter(ctx, FAST)
  t.after(() => interpreter.dispose())
  const before = sessionDirs().length

  await interpreter.run('session-doomed', 'x = 41')
  assert.equal(sessionDirs().length, before + 1)
  emit('session/disposed', { id: 'session-doomed' })
  await eventually(() => sessionDirs().length === before)

  await assert.rejects(() => interpreter.run('session-doomed', 'x'), /NameError/)
})

test('dispose stops every worker and removes every directory', async () => {
  const { ctx } = createContext()
  const interpreter = createInterpreter(ctx, FAST)
  const before = sessionDirs().length

  await interpreter.run('session-1', 'x = 1')
  await interpreter.run('session-2', 'x = 2')
  await interpreter.dispose()
  assert.equal(sessionDirs().length, before)
  await assert.rejects(() => interpreter.run('session-3', 'x = 3'), /shutting down/)
})

test('leftover directories older than the age limit are swept on pool creation', async t => {
  const { ctx } = createContext()
  const stale = mkdtempSync(join(tmpdir(), 'chatdsh-stale-'))
  const fresh = mkdtempSync(join(tmpdir(), 'chatdsh-fresh-'))
  writeFileSync(join(stale, 'old.txt'), 'old')
  utimesSync(stale, new Date('2020-01-01T00:00:00Z'), new Date('2020-01-01T00:00:00Z'))

  const interpreter = createInterpreter(ctx, FAST)
  t.after(async () => {
    await interpreter.dispose()
    rmSync(fresh, { recursive: true, force: true })
  })

  await interpreter.run('session-sweep', '1')
  assert.equal(existsSync(stale), false, 'the stale directory is removed')
  assert.equal(existsSync(fresh), true, 'a recent directory is left alone')
})
