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
  readonly maxMemoryBytes: number
  /** Execution budget of one `run_python` call, in seconds. */
  readonly feedTimeoutSeconds: number
  /** Hard per-turn deadline after which the worker is killed, in seconds. */
  readonly requestTimeoutSeconds: number
  /** Cap on the model-facing output of one call, in characters. */
  readonly maxOutputChars: number
  /** Cap on concurrently checked-out Python workers. */
  readonly maxProcesses: number
  /** Seconds a call waits for a free worker before reporting the interpreter as busy. */
  readonly checkoutTimeoutSeconds: number
  /** Age after which a leftover `chatdsh-*` temp directory is removed, in hours. */
  readonly staleTempDirMaxAgeHours: number
}

/** Every accepted key. */
export type ConfigKey = keyof InterpreterConfig

/** Defaults for every accepted key. */
export const DEFAULT_CONFIG: Readonly<InterpreterConfig> = Object.freeze({
  maxMemoryBytes: 256 * 1024 * 1024,
  feedTimeoutSeconds: 30,
  requestTimeoutSeconds: 60,
  maxOutputChars: 100_000,
  maxProcesses: 8,
  checkoutTimeoutSeconds: 30,
  staleTempDirMaxAgeHours: 24,
})

/** Keys whose value may be fractional (seconds). */
const SECOND_KEYS: ReadonlySet<ConfigKey> = new Set<ConfigKey>([
  'feedTimeoutSeconds',
  'requestTimeoutSeconds',
  'checkoutTimeoutSeconds',
])

/** Keys whose value must be an integer. */
const INTEGER_KEYS: ReadonlySet<ConfigKey> = new Set<ConfigKey>([
  'maxMemoryBytes',
  'maxOutputChars',
  'maxProcesses',
  'staleTempDirMaxAgeHours',
])

/** Every accepted key, for diagnostics and tests. */
export const CONFIG_KEYS: readonly ConfigKey[] = Object.freeze(
  Object.keys(DEFAULT_CONFIG) as ConfigKey[],
)

/**
 * Test whether a value names one accepted key.
 * @param key - raw mapping key.
 * @returns whether the key is part of {@link InterpreterConfig}.
 */
function isConfigKey(key: string): key is ConfigKey {
  return (CONFIG_KEYS as readonly string[]).includes(key)
}

/**
 * Validate one supplied value.
 * @param key - configuration key, for the error message.
 * @param value - candidate value from the row config.
 * @returns the validated number.
 * @throws {Error} when the value is not a positive finite number of the right kind.
 */
function positiveNumber(key: ConfigKey, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`chatdsh: ${key} must be a positive finite number, got ${JSON.stringify(value)}`)
  }
  if (INTEGER_KEYS.has(key) && !Number.isInteger(value)) {
    throw new Error(`chatdsh: ${key} must be a positive integer, got ${JSON.stringify(value)}`)
  }
  if (!INTEGER_KEYS.has(key) && !SECOND_KEYS.has(key)) {
    throw new Error(`chatdsh: ${key} has no declared kind`)
  }
  return value
}

/**
 * Resolve a raw row config into complete, validated settings.
 * @param raw - `config` mapping of the row, as written in the preset declaration.
 * @returns complete settings with every default applied.
 * @throws {Error} for an unknown key or an invalid value.
 */
export function resolveConfig(raw: unknown): InterpreterConfig {
  if (raw === undefined || raw === null) return { ...DEFAULT_CONFIG }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('chatdsh: config must be a mapping')
  }
  const supplied = raw as Record<string, unknown>
  const unknown = Object.keys(supplied).filter(key => !isConfigKey(key))
  if (unknown.length > 0) {
    throw new Error(`chatdsh: unknown config ${unknown.length === 1 ? 'key' : 'keys'} ${unknown.join(', ')}; accepted keys: ${CONFIG_KEYS.join(', ')}`)
  }
  const resolved: Record<ConfigKey, number> = { ...DEFAULT_CONFIG }
  for (const [key, value] of Object.entries(supplied)) {
    if (value === undefined) continue
    // `unknown` was filtered against CONFIG_KEYS above.
    if (!isConfigKey(key)) continue
    resolved[key] = positiveNumber(key, value)
  }
  return resolved
}
