import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_CONFIG } from '../lib/config.js'
import { IMPORTABLE_MODULES } from '../lib/monty-subset.js'
import { CHAT_TOOLS } from '../lib/restrict.js'
import type { Interpreter, RunOptions, RunPythonOutput } from '../lib/interpreter.js'
import { createRunPythonTool, TOOL_NAME } from '../lib/tool.js'
import type { ToolRunContext } from '../lib/contracts.js'

/** One recorded interpreter call. */
interface RecordedCall {
  readonly sessionId: string
  readonly code: string
  readonly signal: AbortSignal | undefined
}

/**
 * Build an interpreter stand-in that records calls.
 * @returns the fake interpreter and its call log.
 */
function fakeInterpreter(): { readonly calls: RecordedCall[]; readonly interpreter: Interpreter } {
  const calls: RecordedCall[] = []
  return {
    calls,
    interpreter: {
      async run(sessionId: string, code: string, options: RunOptions = {}): Promise<RunPythonOutput> {
        calls.push({ sessionId, code, signal: options.signal })
        return { text: `ran ${code.length} characters` }
      },
      async dispose(): Promise<void> {},
    },
  }
}

/**
 * Build the execution context a tool body receives.
 * @param agentId - agent id, or undefined for a call outside an agent.
 * @param signal - cancellation signal of the call.
 * @returns the execution context.
 */
function execution(agentId: string | undefined, signal?: AbortSignal): ToolRunContext {
  return {
    callId: 'call-1',
    rootCallId: 'call-1',
    name: TOOL_NAME,
    arguments: {},
    ...agentId === undefined ? {} : { agent: { id: agentId } },
    signal: signal ?? new AbortController().signal,
    token: Symbol('token'),
    deferContext() {},
    concludeTurn() {},
  } as unknown as ToolRunContext
}

test('the definition declares the model-facing contract', () => {
  const tool = createRunPythonTool(fakeInterpreter().interpreter, DEFAULT_CONFIG)

  assert.equal(tool.name, TOOL_NAME)
  assert.match(tool.description, /sandboxed interpreter/)
  assert.match(tool.description, /Monty, a Python 3.14 subset rather than CPython/)
  assert.match(tool.description, /persist between calls/)
  assert.ok(
    tool.description.includes(`Importable modules: ${IMPORTABLE_MODULES.join(', ')}`),
    'the description lists exactly the modules the tests verify',
  )
  assert.doesNotMatch(tool.description, /and more/)
  assert.match(tool.description, /generator functions \(yield\)/)
  assert.match(tool.description, /trailing expression's value is captured automatically/)
  assert.match(tool.description, /Each snippet is type-checked/)
  assert.match(tool.description, /\/work/)
  const code = (tool.parameters as { properties?: { code?: { description?: unknown } } }).properties?.code
  assert.match(String(code?.description), /next line of the session's REPL/)
  const parameters = tool.parameters as Record<string, unknown>
  assert.equal(parameters['type'], 'object')
  assert.deepEqual(parameters['required'], ['code'])
  assert.equal(parameters['additionalProperties'], false)
  assert.equal(tool.output.schema.type, 'object')
  assert.deepEqual(tool.output.schema.required, ['text'])
  assert.deepEqual(tool.output.render({ code: '1' }, { text: 'ok' }), [{ type: 'text', text: 'ok' }])
})

test('limits in the description follow the resolved config', () => {
  const tool = createRunPythonTool(fakeInterpreter().interpreter, {
    ...DEFAULT_CONFIG,
    feedTimeoutSeconds: 7,
    maxMemoryBytes: 64 * 1024 * 1024,
    maxOutputChars: 1234,
  })
  assert.match(tool.description, /7s of execution, 64 MiB of memory, 1234 characters/)
})

test('the tool is declared exclusive and carries a timeout budget', () => {
  const tool = createRunPythonTool(fakeInterpreter().interpreter, DEFAULT_CONFIG)
  assert.equal(tool.isConcurrencySafe?.({ code: '1' }), false)
  assert.equal(tool.timeoutMs, DEFAULT_CONFIG.requestTimeoutSeconds * 1000 + 5000)
})

test('execution routes the code and signal to the session interpreter', async () => {
  const { calls, interpreter } = fakeInterpreter()
  const tool = createRunPythonTool(interpreter, DEFAULT_CONFIG)
  const controller = new AbortController()
  const value = await tool.execute({ code: 'print(1)' }, execution('session-1', controller.signal))

  assert.deepEqual(value, { text: 'ran 8 characters' })
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.sessionId, 'session-1')
  assert.equal(calls[0]?.code, 'print(1)')
  assert.equal(calls[0]?.signal, controller.signal)
})

test('malformed arguments fail with an actionable message', async () => {
  const tool = createRunPythonTool(fakeInterpreter().interpreter, DEFAULT_CONFIG)
  await assert.rejects(() => tool.execute(null, execution('s')), /expects an object/)
  await assert.rejects(() => tool.execute({}, execution('s')), /needs "code"/)
  await assert.rejects(() => tool.execute({ code: '   ' }, execution('s')), /non-empty string/)
  await assert.rejects(() => tool.execute({ code: 42 }, execution('s')), /non-empty string/)
})

test('execution outside an agent session fails instead of guessing a session', async () => {
  const tool = createRunPythonTool(fakeInterpreter().interpreter, DEFAULT_CONFIG)
  await assert.rejects(() => tool.execute({ code: '1' }, execution(undefined)), /live agent session/)
})

test('the pending call presents the code as an execution card', () => {
  const tool = createRunPythonTool(fakeInterpreter().interpreter, DEFAULT_CONFIG)
  const view = tool.presentCall?.({ code: 'print(1)' })
  assert.equal(view?.card, 'generic')
  assert.equal(view?.card === 'generic' ? view.kind : undefined, 'execute')
  assert.equal(view?.title, 'Run Python')
  assert.equal(view?.card === 'generic' ? view.rawInput : undefined, 'print(1)')

  const long = tool.presentCall?.({ code: 'x'.repeat(5000) })
  const rawInput = long?.card === 'generic' ? long.rawInput : undefined
  assert.match(String(rawInput), /code truncated/)
  assert.ok(String(rawInput).length < 2100)
})

test('the preset exposes exactly the tools the interpreter narrows to', () => {
  assert.deepEqual([...CHAT_TOOLS], ['web_search', 'web_fetch', 'run_python'])
  assert.ok(Object.isFrozen(CHAT_TOOLS))
})
