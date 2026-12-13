/**
 * The Python interpreter behind `run_python`: one Monty worker pool, one
 * checked-out session per DSH session, and one temp directory mounted at
 * `/work`.
 *
 * Everything here is lazy. The preset declaration is activated eagerly for
 * every profile that mounts it, so the module imports no native code, spawns no
 * worker, and creates no directory until a Chat session actually calls the
 * tool. Dropping the plugin drops the pool and every session.
 *
 * State is keyed by session id, not by agent: DSH may recreate the agent of a
 * session (resume, compaction), while the Python globals belong to the session
 * the model has been talking to. `session/disposed` releases that state.
 * @module chatdsh/interpreter
 */

import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Monty, MontySession } from '@pydantic/monty'
import type { MountDir } from '@pydantic/monty/node'
import type { InterpreterConfig } from './config.js'
import { renderPythonValue, truncateText } from './format.js'
import { TYPE_CHECK_FALLBACK_RULES } from './monty-subset.js'

/** The Monty entry point namespace, imported lazily. */
type MontyCore = typeof import('@pydantic/monty')

/** The Monty Node subpath, imported lazily for `MountDir`. */
type MontyNode = typeof import('@pydantic/monty/node')

/** Prefix of every temp directory this plugin owns; the stale sweep matches only it. */
const TEMP_PREFIX = 'chatdsh-'

/** Virtual sandbox path of the per-session temp directory. */
const WORK_PATH = '/work'

/** Wall-clock backstop (seconds) for an uncooperative feed, on top of the in-worker limit. */
const FEED_GRACE_SECONDS = 1

/** Longest teardown wait (ms) before teardown stops waiting for a worker to exit. */
const TEARDOWN_DEADLINE_MS = 5000

/** Name of the Python module a traceback reports. */
const SCRIPT_NAME = 'run_python.py'

/** Longest type-checker diagnostic text handed to the model, in characters. */
const TYPE_CHECK_DIAGNOSTICS_MAX_CHARS = 6000

/** Rule codes whose diagnostics may describe dynamically created names, not mistakes. */
const TYPE_CHECK_FALLBACK: ReadonlySet<string> = new Set(TYPE_CHECK_FALLBACK_RULES)

/** Canonical output of one successful call. */
export interface RunPythonOutput {
  readonly text: string
}

/** Options for one execution. */
export interface RunOptions {
  /** Cancellation forwarded from the tool call. */
  readonly signal?: AbortSignal | undefined
}

/** The tool-facing interpreter of one preset activation. */
export interface Interpreter {
  /**
   * Execute one snippet on a session's worker.
   * @param sessionId - DSH session id of the calling agent.
   * @param code - Python source.
   * @param options - cancellation of the tool call.
   * @returns the model-facing text.
   */
  run(sessionId: string, code: string, options?: RunOptions): Promise<RunPythonOutput>
  /** Stop every worker and remove every directory this activation owns. */
  dispose(): Promise<void>
}

/** Live state of one DSH session. */
interface SessionState {
  readonly sessionId: string
  readonly dir: string
  readonly mount: MontyDir
  readonly session: MontySession
  released: boolean
}

/** The mount type, named separately so the module can stay type-only above. */
type MontyDir = MountDir

/** Output collected from one feed. */
interface OutputCapture {
  stdout: string
  stderr: string
  truncated: boolean
}

/** Loaded binding, or the failure to report per call. */
interface LoadedMonty {
  readonly core?: MontyCore
  readonly node?: MontyNode
  readonly failure?: unknown
}

/**
 * Error shaped as a framework cancellation, so a superseded tool call settles as
 * `ABORTED` instead of a Python failure.
 * @returns the cancellation error.
 */
function abortError(): Error {
  const error = new Error('run_python aborted')
  error.name = 'AbortError'
  return error
}

/**
 * Wait for a promise, giving up after a deadline.
 * @param promise - work to wait for.
 * @param ms - deadline in milliseconds.
 * @returns nothing; the promise's rejection is ignored.
 */
async function withDeadline(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  try {
    await Promise.race([
      promise.catch(() => undefined),
      new Promise<void>(resolve => {
        timer = setTimeout(resolve, ms)
        timer.unref()
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Remove one directory, ignoring failures (a busy worker may still hold it).
 * @param dir - absolute directory path.
 */
function removeDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  } catch {
    // A leftover directory is swept on the next pool creation.
  }
}

/**
 * Read a short description of an unknown failure.
 * @param error - thrown value.
 * @returns one line of text.
 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Read the rule codes out of a type-checker diagnostic block.
 *
 * The checkout renders diagnostics in ty's `concise` format, where every line
 * starts with `<script>:<line>:<column>: error[<rule>] …` (or `warning[…]`); a
 * rendering without any `error[…]` line is advisory only when it also carries
 * warnings, so an unrecognised format stays a definitive failure.
 * @param diagnostics - rendered `MontyTypingError` text.
 * @returns the distinct rule codes, in first-seen order.
 */
function typeCheckRuleCodes(diagnostics: string): readonly string[] {
  const codes: string[] = []
  for (const match of diagnostics.matchAll(/\berror\[([a-z0-9-]+)\]/g)) {
    const code = match[1]
    if (code !== undefined && !codes.includes(code)) codes.push(code)
  }
  return codes
}

/**
 * Test whether a rejected snippet carries only advisory diagnostics.
 *
 * `exec`, attributes assigned outside `__init__`, and `from __future__ import
 * annotations` all work at run time but are invisible to Monty's stubs.
 * Warnings are advisory too: ty reports `unused-awaitable`,
 * `unused-type-ignore-comment` and similar at warning severity, and Monty
 * still raises, so such a block must not stop a snippet from running. An
 * unrecognised rendering (no rule code at all) is not advisory.
 * @param diagnostics - rendered `MontyTypingError` text.
 * @returns whether the block may describe working code.
 */
function isAdvisoryRejection(diagnostics: string): boolean {
  const codes = typeCheckRuleCodes(diagnostics)
  if (codes.length === 0) return /\bwarning\[[a-z0-9-]+\]/.test(diagnostics)
  return codes.every(code => TYPE_CHECK_FALLBACK.has(code))
}

/**
 * Read the construct a parser rejection names.
 * @param error - failure thrown by the binding.
 * @param core - the loaded Monty namespace.
 * @returns the construct Monty cannot parse, or undefined for other failures.
 */
function parserLimitation(error: unknown, core: MontyCore): string | undefined {
  if (!(error instanceof core.MontyRuntimeError) && !(error instanceof core.MontySyntaxError)) return undefined
  const message = error.exception.message
  const unsupported = /monty syntax parser does not yet support (.+)/i.exec(message)
  if (unsupported?.[1] !== undefined) return unsupported[1]
  const syntax = /(.+?) is not yet supported/i.exec(message)
  return syntax?.[1]
}

/**
 * The output sections collected so far.
 * @param capture - collected output.
 * @returns stdout, then stderr, in reading order.
 */
function outputSections(capture: OutputCapture): string[] {
  const parts: string[] = []
  if (capture.stdout !== '') parts.push(capture.stdout.replace(/\n$/, ''))
  if (capture.stderr !== '') parts.push(`[stderr]\n${capture.stderr.replace(/\n$/, '')}`)
  if (capture.truncated) parts.push('… [output truncated]')
  return parts
}

/**
 * Join the output collected before a failure with the failure's own text.
 * @param capture - collected output.
 * @param lines - failure sections in reading order.
 * @returns the text a model reads.
 */
function joinSections(capture: OutputCapture, ...lines: readonly (string | undefined)[]): string {
  const parts = outputSections(capture)
  for (const line of lines) {
    if (line !== undefined && line !== '') parts.push(line)
  }
  return parts.join('\n\n')
}

/**
 * Compose the successful result text.
 * @param capture - collected output.
 * @param value - trailing expression value.
 * @returns the text a model reads.
 */
function successText(capture: OutputCapture, value: unknown): RunPythonOutput['text'] {
  const parts = outputSections(capture)
  const rendered = renderPythonValue(value)
  if (rendered !== undefined) parts.push(`[result] ${truncateText(rendered, 2000)}`)
  return parts.length === 0 ? '(no output)' : parts.join('\n\n')
}

/**
 * Build the interpreter facade for one activation of the preset row.
 * @param ctx - the preset-scope Cordis context (an agent-scope ancestor).
 * @param config - validated settings from `resolveConfig`.
 * @returns the tool-facing interpreter.
 */
export function createInterpreter(ctx: Context, config: InterpreterConfig): Interpreter {
  const states = new Map<string, SessionState>()
  const queues = new Map<string, Promise<void>>()
  let modules: LoadedMonty | undefined
  let poolPromise: Promise<Monty> | undefined
  let poolFailure: Error | undefined
  let disposed = false

  /**
   * Import the binding once. A failure is retained and reported per call: the
   * preset stays mounted, and the tool explains itself instead of the profile
   * failing to boot on an unsupported platform.
   * @returns the imported modules, or the retained failure.
   */
  async function loadMonty(): Promise<LoadedMonty> {
    if (modules !== undefined) return modules
    try {
      const [core, node] = await Promise.all([import('@pydantic/monty'), import('@pydantic/monty/node')])
      modules = { core, node }
    } catch (error) {
      modules = { failure: error }
    }
    return modules
  }

  /**
   * Delete temp directories this plugin left behind in an earlier run.
   *
   * Only directories carrying this plugin's prefix are considered, and only
   * when they are older than the configured age, so a concurrently running DSH
   * process keeps its live session directories.
   */
  function sweepStaleTempDirs(): void {
    const cutoff = Date.now() - config.staleTempDirMaxAgeHours * 60 * 60 * 1000
    let names: string[]
    try {
      names = readdirSync(tmpdir())
    } catch (error) {
      ctx.logger.debug(`chatdsh: cannot read the temp directory: ${describeError(error)}`)
      return
    }
    for (const name of names) {
      if (!name.startsWith(TEMP_PREFIX)) continue
      const path = join(tmpdir(), name)
      try {
        if (statSync(path).mtimeMs > cutoff) continue
      } catch {
        continue
      }
      removeDir(path)
      ctx.logger.debug(`chatdsh: removed stale interpreter directory ${path}`)
    }
  }

  /**
   * Create the worker pool on first use.
   * @returns the live pool.
   * @throws {Error} naming why the interpreter cannot start.
   */
  async function ensurePool(): Promise<Monty> {
    if (poolFailure !== undefined) throw poolFailure
    if (poolPromise !== undefined) return poolPromise
    poolPromise = (async () => {
      const loaded = await loadMonty()
      if (loaded.failure !== undefined || loaded.core === undefined) {
        throw new Error(`the Python interpreter is unavailable on this host: ${describeError(loaded.failure)}`)
      }
      sweepStaleTempDirs()
      const pool = await loaded.core.Monty.create({
        minProcesses: 0,
        maxProcesses: config.maxProcesses,
        checkoutTimeout: config.checkoutTimeoutSeconds,
        requestTimeout: config.requestTimeoutSeconds,
        feedDurationLimitGrace: FEED_GRACE_SECONDS,
      })
      if (disposed) {
        await withDeadline(pool.close(), TEARDOWN_DEADLINE_MS)
        throw new Error('chatdsh: interpreter is shutting down')
      }
      ctx.logger.debug(`chatdsh: Python worker pool started (max ${config.maxProcesses} workers)`)
      return pool
    })()
    try {
      return await poolPromise
    } catch (error) {
      poolFailure = error instanceof Error ? error : new Error(String(error))
      poolPromise = undefined
      throw poolFailure
    }
  }

  /**
   * Release one session's worker, mount, and directory without blocking the
   * caller: a worker stuck in a turn is killed by the pool's hard deadline.
   * @param state - state to release.
   */
  function releaseState(state: SessionState): void {
    if (state.released) return
    state.released = true
    const closing = (async () => {
      try {
        await state.session.close()
      } catch {
        // A killed worker is already gone; nothing to release.
      }
      try {
        state.mount.close()
      } catch {
        // Windows needs the mount closed before the directory can be removed.
      }
      removeDir(state.dir)
    })()
    closing.catch(() => undefined)
  }

  /**
   * Tear one session's state down immediately, used by unload where waiting is
   * not an option.
   * @param state - state to drop.
   */
  function forceRelease(state: SessionState): void {
    state.released = true
    try {
      state.mount.close()
    } catch {
      // Already closed.
    }
    removeDir(state.dir)
    state.session.close().catch(() => undefined)
  }

  /**
   * Create the state of one session: temp directory, `/work` mount, and a
   * dedicated worker that keeps its Python globals between calls.
   * @param sessionId - DSH session id.
   * @returns the new state.
   */
  async function createState(sessionId: string): Promise<SessionState> {
    const pool = await ensurePool()
    const loaded = await loadMonty()
    if (loaded.node === undefined) {
      throw new Error(`the Python interpreter is unavailable on this host: ${describeError(loaded.failure)}`)
    }
    const dir = mkdtempSync(join(tmpdir(), TEMP_PREFIX))
    let mount: MontyDir | undefined
    try {
      mount = new loaded.node.MountDir({ hostPath: dir, virtualPath: WORK_PATH, mode: 'read-write' })
      const session = await pool.checkout({
        limits: {
          maxMemory: config.maxMemoryBytes,
          maxFeedDurationSecs: config.feedTimeoutSeconds,
          maxRecursionDepth: 1000,
        },
        scriptName: SCRIPT_NAME,
        // Check every snippet before it runs, and render the diagnostics in
        // ty's concise form so a rejected snippet reads as fixable lines.
        typeCheck: true,
        typeCheckFormat: 'concise',
      })
      return { sessionId, dir, mount, session, released: false }
    } catch (error) {
      try {
        mount?.close()
      } catch {
        // Nothing was opened yet.
      }
      removeDir(dir)
      throw error
    }
  }

  /**
   * Resolve the live state of a session, creating it on first use.
   * @param sessionId - DSH session id.
   * @returns the state.
   */
  async function ensureState(sessionId: string): Promise<SessionState> {
    const existing = states.get(sessionId)
    if (existing !== undefined && !existing.released) return existing
    const state = await createState(sessionId)
    if (disposed) {
      forceRelease(state)
      throw new Error('chatdsh: interpreter is shutting down')
    }
    states.set(sessionId, state)
    return state
  }

  /**
   * Feed one snippet with cancellation support.
   *
   * Monty cannot interrupt a running worker cooperatively, so cancellation
   * drops the session state and closes the worker; the pool's hard request
   * deadline ends the abandoned turn, and the next call starts a fresh worker.
   * @param state - live session state.
   * @param code - Python source.
   * @param printCallback - output sink.
   * @param signal - caller cancellation.
   * @param skipTypeCheck - run the snippet without the type check.
   * @returns the trailing expression value.
   */
  function feed(
    state: SessionState,
    code: string,
    printCallback: (stream: 'stdout' | 'stderr', text: string) => void,
    signal: AbortSignal | undefined,
    skipTypeCheck: boolean,
  ): Promise<unknown> {
    if (signal?.aborted === true) return Promise.reject(abortError())
    const running = state.session.feedRun(code, { mount: state.mount, printCallback, skipTypeCheck })
    if (signal === undefined) return running
    return new Promise<unknown>((resolve, reject) => {
      let settled = false
      const onAbort = (): void => {
        if (settled) return
        settled = true
        states.delete(state.sessionId)
        releaseState(state)
        reject(abortError())
      }
      signal.addEventListener('abort', onAbort, { once: true })
      running.then(
        result => {
          if (settled) return
          settled = true
          signal.removeEventListener('abort', onAbort)
          resolve(result)
        },
        (error: unknown) => {
          if (settled) return
          settled = true
          signal.removeEventListener('abort', onAbort)
          reject(error instanceof Error ? error : new Error(String(error)))
        },
      )
    })
  }

  /**
   * Describe one failure as model-facing text, releasing state when the worker
   * cannot be trusted any more.
   * @param error - failure thrown by the binding.
   * @param state - session state the failure belongs to.
   * @param signal - caller cancellation.
   * @param capture - output collected before the failure.
   * @returns the error to throw.
   */
  function failureOf(error: unknown, state: SessionState, signal: AbortSignal | undefined, capture: OutputCapture): Error {
    if (signal?.aborted === true || state.released) return abortError()
    const core = modules?.core
    const details = describeError(error)
    if (core !== undefined && error instanceof core.MontyCrashedError) {
      states.delete(state.sessionId)
      releaseState(state)
      return new Error(joinSections(capture,
        `The Python interpreter was stopped after ${config.requestTimeoutSeconds}s without finishing, or it crashed; its state was reset. Variables and imports are gone, files under ${WORK_PATH} are kept.`,
        `detail: ${details}`))
    }
    if (core !== undefined && error instanceof core.MontyTypingError) {
      // ty's rendering ends with a blank line; drop it so the message does not
      // grow a gap between the diagnostics and the advice.
      const diagnostics = truncateText(error.display(), TYPE_CHECK_DIAGNOSTICS_MAX_CHARS).replace(/\n+$/, '')
      const codes = typeCheckRuleCodes(diagnostics)
      // The checker reports unparsable code as `invalid-syntax`; say so, since
      // that is what the model sees in CPython too.
      if (codes.length > 0 && codes.every(code => code === 'invalid-syntax')) {
        return new Error(joinSections(capture, `Python syntax error (the snippet did not run):\n${diagnostics}`))
      }
      return new Error(joinSections(capture,
        `Type check failed, so the snippet did not run:\n${diagnostics}`,
        'Fix the reported lines and call run_python again.'))
    }
    const limitation = core === undefined ? undefined : parserLimitation(error, core)
    if (limitation !== undefined) {
      return new Error(joinSections(capture,
        `Monty, the Python subset this tool runs, does not support ${limitation}; nothing was executed. Rewrite the code without it.`))
    }
    if (core !== undefined && error instanceof core.MontyRuntimeError) {
      const typeName = error.exception?.typeName ?? ''
      const table = error.display('traceback')
      if (typeName === 'TimeoutError') {
        return new Error(joinSections(capture,
          `Python exceeded the ${config.feedTimeoutSeconds}s execution limit and was stopped. Variables defined before the stop are kept.`,
          table))
      }
      return new Error(joinSections(capture, 'Python raised an exception:', table))
    }
    if (core !== undefined && error instanceof core.MontySyntaxError) {
      return new Error(joinSections(capture, `Python syntax error (the snippet did not run):\n${error.display('traceback')}`))
    }
    if (error instanceof Error && error.name === 'TimeoutError') {
      return new Error(joinSections(capture,
        `The Python interpreter is busy: no worker became free within ${config.checkoutTimeoutSeconds}s. Try again in a moment.`,
        `detail: ${details}`))
    }
    return new Error(joinSections(capture, `Python interpreter error: ${details}`))
  }

  /**
   * Run one snippet on a session's state and render its result.
   * @param state - live session state.
   * @param code - Python source from the model.
   * @param signal - caller cancellation.
   * @returns the model-facing text.
   */
  async function execute(state: SessionState, code: string, signal: AbortSignal | undefined): Promise<RunPythonOutput> {
    const capture: OutputCapture = { stdout: '', stderr: '', truncated: false }

    /**
     * Append sandbox output up to the configured cap.
     * @param stream - `stdout` or `stderr`.
     * @param text - chunk from the worker.
     */
    const printCallback = (stream: 'stdout' | 'stderr', text: string): void => {
      const current = capture[stream]
      if (current.length >= config.maxOutputChars) {
        capture.truncated = true
        return
      }
      const next = current + text
      if (next.length > config.maxOutputChars) {
        capture[stream] = next.slice(0, config.maxOutputChars)
        capture.truncated = true
        return
      }
      capture[stream] = next
    }

    let value: unknown = undefined
    const core = modules?.core
    try {
      value = await feed(state, code, printCallback, signal, false)
    } catch (error) {
      if (core !== undefined && error instanceof core.MontyTypingError && isAdvisoryRejection(error.display())) {
        // Monty's stubs cannot see names created at run time (`exec`, attributes
        // assigned outside `__init__`, `from __future__ import annotations`) and
        // ty's warnings are style advice, so a rejection made only of those is
        // retried without the check rather than reported as a mistake.
        if (signal?.aborted === true || state.released) throw abortError()
        ctx.logger.debug('chatdsh: type checking only flagged names, imports, or warnings; running the snippet unchecked')
        try {
          value = await feed(state, code, printCallback, signal, true)
        } catch (retryError) {
          throw failureOf(retryError, state, signal, capture)
        }
        return { text: successText(capture, value) }
      }
      throw failureOf(error, state, signal, capture)
    }
    return { text: successText(capture, value) }
  }

  /**
   * Serialize calls of one session: a worker runs one head at a time, and a
   * second call would otherwise race the first on the same globals.
   * @param sessionId - DSH session id.
   * @param task - work to run once the previous call settled.
   * @returns the task's result.
   */
  function enqueue<T>(sessionId: string, task: () => Promise<T>): Promise<T> {
    const tail = queues.get(sessionId) ?? Promise.resolve()
    const result = tail.then(task, task)
    const settle = (): void => {
      if (queues.get(sessionId) === next) queues.delete(sessionId)
    }
    const next = result.then(settle, settle)
    queues.set(sessionId, next)
    return result
  }

  // Session state follows the live session, not the agent driving it.
  ctx.effect(() => ctx.on('session/disposed', session => {
    const state = states.get(String(session.id))
    if (state === undefined) return
    states.delete(String(session.id))
    releaseState(state)
  }), 'chatdsh.session-disposed')

  return {
    async run(sessionId, code, options = {}) {
      if (disposed) throw new Error('chatdsh: interpreter is shutting down')
      const signal = options.signal
      return enqueue(String(sessionId), async () => {
        if (disposed) throw new Error('chatdsh: interpreter is shutting down')
        if (signal?.aborted === true) throw abortError()
        const state = await ensureState(String(sessionId))
        return execute(state, code, signal)
      })
    },

    async dispose() {
      if (disposed) return
      disposed = true
      const live = [...states.values()]
      states.clear()
      live.forEach(forceRelease)
      if (poolPromise !== undefined) {
        const pool = await Promise.race([
          poolPromise.catch(() => undefined),
          new Promise<undefined>(resolve => {
            const timer = setTimeout(() => resolve(undefined), 1000)
            timer.unref()
          }),
        ])
        if (pool !== undefined) await withDeadline(pool.close(), TEARDOWN_DEADLINE_MS)
      }
      ctx.logger.debug('chatdsh: Python workers stopped')
    },
  }
}
