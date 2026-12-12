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
import type { Interpreter } from './interpreter.js';
import type { ToolDefinition } from './contracts.js';
import type { InterpreterConfig } from './config.js';
/** Model-facing tool name. */
export declare const TOOL_NAME: "run_python";
/**
 * Build the `run_python` definition for one interpreter.
 * @param interpreter - the session-keyed interpreter.
 * @param config - validated interpreter settings.
 * @returns a registry-ready tool definition.
 */
export declare function createRunPythonTool(interpreter: Interpreter, config: InterpreterConfig): ToolDefinition;
//# sourceMappingURL=tool.d.ts.map