/**
 * Text rendering for values that cross the Python sandbox boundary.
 *
 * The binding converts Python values into a small set of JavaScript shapes
 * (documented in `@pydantic/monty`): primitives, `Array` (list and tuple),
 * `Map` (dict), `Set` (set and frozenset), `Buffer` (bytes), and tagged marker
 * objects for datetime, decimal, complex, and builtin values. This module turns
 * those shapes into the compact text a model reads in a tool result, matching
 * Python's own rendering where that is unambiguous and degrading gracefully
 * everywhere else.
 * @module chatdsh/format
 */
/**
 * Truncate text to a character cap, appending how much was dropped.
 * @param text - text to bound.
 * @param maxChars - cap in characters, or a non-positive value for no cap.
 * @returns the text, or its head plus a truncation note.
 */
export declare function truncateText(text: string, maxChars: number): string;
/**
 * Render the trailing expression of one `run_python` call.
 *
 * `None` renders as nothing, matching a Python REPL: a call that only printed
 * output therefore has no result line. Text is capped so one deep or wide value
 * cannot flood the request.
 * @param value - value returned by the sandbox.
 * @param maxChars - cap on the rendered text in characters.
 * @returns rendered text, or undefined when the value prints nothing.
 */
export declare function renderPythonValue(value: unknown, maxChars?: number): string | undefined;
//# sourceMappingURL=format.d.ts.map