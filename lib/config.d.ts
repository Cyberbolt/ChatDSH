/**
 * Runtime configuration of the `run_python` row.
 *
 * The row accepts a plain mapping from the preset declaration (or any profile
 * patch that overrides this row) and validates it by hand: the bundle declares
 * no `Config` schema, so it takes no schemastery dependency, and every mistake
 * surfaces as a readable activation error instead of a silently ignored key.
 * @module chatdsh/config
 */
/** Validated settings of the interpreter row. */
export interface InterpreterConfig {
    /** Per-session sandbox memory cap in bytes. */
    readonly maxMemoryBytes: number;
    /** Execution budget of one `run_python` call, in seconds. */
    readonly feedTimeoutSeconds: number;
    /** Hard per-turn deadline after which the worker is killed, in seconds. */
    readonly requestTimeoutSeconds: number;
    /** Cap on the model-facing output of one call, in characters. */
    readonly maxOutputChars: number;
    /** Cap on concurrently checked-out Python workers. */
    readonly maxProcesses: number;
    /** Seconds a call waits for a free worker before reporting the interpreter as busy. */
    readonly checkoutTimeoutSeconds: number;
    /** Age after which a leftover `chatdsh-*` temp directory is removed, in hours. */
    readonly staleTempDirMaxAgeHours: number;
}
/** Every accepted key. */
export type ConfigKey = keyof InterpreterConfig;
/** Defaults for every accepted key. */
export declare const DEFAULT_CONFIG: Readonly<InterpreterConfig>;
/** Every accepted key, for diagnostics and tests. */
export declare const CONFIG_KEYS: readonly ConfigKey[];
/**
 * Resolve a raw row config into complete, validated settings.
 * @param raw - `config` mapping of the row, as written in the preset declaration.
 * @returns complete settings with every default applied.
 * @throws {Error} for an unknown key or an invalid value.
 */
export declare function resolveConfig(raw: unknown): InterpreterConfig;
//# sourceMappingURL=config.d.ts.map