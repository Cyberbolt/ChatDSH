/**
 * The `run_python` tool definition.
 *
 * The definition is written by hand rather than through the first-party
 * `defineTool` helper: the helper lives in a package that resolves from the DSH
 * installation, and this bundle deliberately imports none of the Host packages
 * at run time. The shape is the same — name, model-facing description, an
 * open-object parameter schema, a mandatory canonical output declaration, and
 * execution — and the compiler checks it against the real contract types.
 * @module chatdsh/tool
 */

import type { Interpreter, RunPythonOutput } from './interpreter.js'
import type { ToolCallView, ToolDefinition, ToolOutputContent, ToolOutputValue, ToolRunContext } from './contracts.js'
import type { InterpreterConfig } from './config.js'
import { IMPORTABLE_MODULES, MONTY_MISSING_CONSTRUCTS } from './monty-subset.js'

/** Model-facing tool name. */
export const TOOL_NAME = 'run_python' as const

/** Longest code excerpt the pending-call card shows. */
const PRESENT_CODE_MAX_CHARS = 2000

/**
 * Render a byte budget the way a reader expects it.
 * @param bytes - byte count.
 * @returns human-readable size.
 */
function humanBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${Math.round(bytes / (1024 * 1024 * 1024))} GiB`
  return `${Math.round(bytes / (1024 * 1024))} MiB`
}

/**
 * Build the model-facing description from the live limits.
 * @param config - validated interpreter settings.
 * @returns the tool description.
 */
function descriptionOf(config: InterpreterConfig): string {
  return [
    "Run Python code in a sandboxed interpreter and return what it printed plus the value of its last expression.",
    '',
    'The interpreter is Monty, a Python 3.14 subset rather than CPython. State is REPL-style: variables, functions, classes, and imports persist between calls of one session, so build a computation up across calls.',
    '',
    `Importable modules: ${IMPORTABLE_MODULES.join(', ')}. Other standard-library modules raise ModuleNotFoundError, as do third-party packages: there is no pip, no network, no subprocesses, and no host filesystem. A .py file in /work imports by its module name.`,
    '',
    `Monty lacks a few common constructs: ${MONTY_MISSING_CONSTRUCTS.join(', ')}. Rewrite without them; comprehensions, generator expressions, async/await, match, and dataclasses do work.`,
    '',
    "/work is this session's private directory and the working directory, so open('notes.txt', 'w') and Path('notes.txt') reach /work/notes.txt. Files there persist between calls and are deleted when the session ends. An imported module is cached, so after editing /work/helpers.py use exec(open('/work/helpers.py').read()) to run the new source instead of importing it again.",
    '',
    "A trailing expression's value is captured automatically and returned on a [result] line — no print() needed. print() is for progress output only; its text comes back first, and a call that prints nothing and returns None answers \"(no output)\".",
    '',
    `Each snippet is type-checked first: when the checker finds a real error the snippet does not run and its diagnostics come back instead, so fix the reported lines and call run_python again. Limits per call: ${config.feedTimeoutSeconds}s of execution, ${humanBytes(config.maxMemoryBytes)} of memory, ${config.maxOutputChars} characters of output. Failures return a Python traceback and leave the session usable. Use web_search and web_fetch for anything that needs the internet.`,
  ].join('\n')
}

/**
 * Read the canonical value a renderer receives, narrowing the declared schema
 * at run time instead of trusting the executor's projection.
 * @param value - canonical value from the executor.
 * @returns the text to hand the model.
 */
function outputText(value: ToolOutputValue): string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return ''
  const text = (value as { text?: unknown }).text
  return typeof text === 'string' ? text : ''
}

/**
 * Validate the model-supplied arguments.
 * @param args - frozen arguments from the executor.
 * @returns the code.
 * @throws {Error} for anything but a non-empty `code` string.
 */
function readCode(args: unknown): string {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) {
    throw new Error('run_python expects an object with a "code" string')
  }
  const code = (args as { code?: unknown }).code
  if (typeof code !== 'string' || code.trim() === '') {
    throw new Error('run_python needs "code": a non-empty string of Python source')
  }
  return code
}

/**
 * Read the presenting arguments softly: presentation may replay logged
 * arguments from an older schema, so it never throws.
 * @param args - logged or live arguments.
 * @returns the code to show, or an empty string.
 */
function presentedCode(args: unknown): string {
  if (typeof args !== 'object' || args === null) return ''
  const code = (args as { code?: unknown }).code
  return typeof code === 'string' ? code : ''
}

/**
 * Build the `run_python` definition for one interpreter.
 * @param interpreter - the session-keyed interpreter.
 * @param config - validated interpreter settings.
 * @returns a registry-ready tool definition.
 */
export function createRunPythonTool(interpreter: Interpreter, config: InterpreterConfig): ToolDefinition {
  return {
    name: TOOL_NAME,
    description: descriptionOf(config),
    parameters: {
      type: 'object',
      properties: {
        code: {
          type: 'string',
          description: "Python source to run as the next line of the session's REPL. Its printed output and trailing expression value are returned.",
        },
      },
      required: ['code'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
        additionalProperties: false,
      },
      render(_args: unknown, value: ToolOutputValue): ToolOutputContent {
        return [{ type: 'text', text: outputText(value) }]
      },
    },
    // The timeout policy plugin enforces this cooperative budget on
    // `exec.signal`; the hard deadline below it belongs to the Monty pool, so
    // the pool always gives up first and the model reads a Python failure
    // instead of a framework timeout.
    timeoutMs: config.requestTimeoutSeconds * 1000 + 5000,
    // One worker runs one head at a time; overlapping calls would race on the
    // same Python globals.
    isConcurrencySafe: () => false,
    presentCall(args: unknown): ToolCallView | undefined {
      const code = presentedCode(args)
      if (code === '') return undefined
      return {
        card: 'generic',
        title: 'Run Python',
        kind: 'execute',
        rawInput: code.length > PRESENT_CODE_MAX_CHARS
          ? `${code.slice(0, PRESENT_CODE_MAX_CHARS)}\n… (code truncated)`
          : code,
      }
    },
    async execute(args: unknown, exec: ToolRunContext): Promise<RunPythonOutput> {
      const code = readCode(args)
      const sessionId = exec.agent?.id
      if (sessionId === undefined) {
        throw new Error('run_python needs a live agent session; it cannot run outside one')
      }
      return interpreter.run(String(sessionId), code, { signal: exec.signal })
    },
  }
}
