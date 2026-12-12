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
import type { Context } from '@deepseek-ai/cordis';
import type { InterpreterConfig } from './config.js';
/** Canonical output of one successful call. */
export interface RunPythonOutput {
    readonly text: string;
}
/** Options for one execution. */
export interface RunOptions {
    /** Cancellation forwarded from the tool call. */
    readonly signal?: AbortSignal | undefined;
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
    run(sessionId: string, code: string, options?: RunOptions): Promise<RunPythonOutput>;
    /** Stop every worker and remove every directory this activation owns. */
    dispose(): Promise<void>;
}
/**
 * Build the interpreter facade for one activation of the preset row.
 * @param ctx - the preset-scope Cordis context (an agent-scope ancestor).
 * @param config - validated settings from `resolveConfig`.
 * @returns the tool-facing interpreter.
 */
export declare function createInterpreter(ctx: Context, config: InterpreterConfig): Interpreter;
//# sourceMappingURL=interpreter.d.ts.map