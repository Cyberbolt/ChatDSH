/**
 * ChatDSH — an optional `Chat` agent preset for DeepSeek Harness.
 *
 * The bundle does one thing: its patch inserts a `@deepseek-ai/dsh-agent-preset`
 * row named `chat` whose composition is a persona, the two web tools, this
 * package's sandboxed Python interpreter, and compaction. Nothing else in the
 * profile changes: the shipped presets, the default preset, permissions, the
 * sandbox, and the working directory stay exactly as they were, and removing
 * the bundle removes the preset again.
 *
 * This module is the interpreter row itself, named by the preset declaration
 * (and resolvable from the profile, because the bundle is installed there). It
 * registers `run_python` in the preset's scope and narrows each of the preset's
 * agents to the three tools the preset exposes.
 * @module chatdsh
 */
import type { Context } from '@deepseek-ai/cordis';
/** Cordis plugin name used by loader diagnostics. */
export declare const name = "chatdsh-interpreter";
/** Services this row needs: the tool registry it registers into. */
export declare const inject: readonly string[];
/**
 * Activate the interpreter row for one preset mount.
 *
 * Activation is eager — the preset registry mounts a declaration as soon as the
 * preset exists, whether or not a session ever selects it — so everything
 * expensive stays behind the first tool call: no native import, no worker, no
 * temp directory.
 * @param ctx - the preset-scope Cordis context.
 * @param config - row config from the preset declaration.
 * @returns nothing; registrations live inside the preset scope.
 */
export declare function apply(ctx: Context, config: unknown): void;
//# sourceMappingURL=index.d.ts.map