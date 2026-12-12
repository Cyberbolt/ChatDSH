/**
 * The slice of the Harness TypeScript contracts this bundle implements.
 *
 * The types are derived from the published packages rather than restated, so
 * the compiler checks this plugin against the same declarations the Host runs
 * with: `@deepseek-ai/dsh-tools` for tool definitions and restrictions,
 * `@deepseek-ai/dsh-agent` for the agent lifecycle events, and
 * `@deepseek-ai/dsh-session` for session lifecycle events. Those packages are
 * development dependencies only — at run time they resolve from the DSH
 * installation, which is why the bundle declares no dependency on any of them.
 * @module chatdsh/contracts
 */

import type { Context } from '@deepseek-ai/cordis'
// Type-only imports pull each package's `Context`/`Events` augmentation.
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'
import type { ToolCallView } from '@deepseek-ai/dsh-tools/presentation'

export type { ToolCallView }

/** The tool definition contract of the running Harness. */
export type ToolDefinition = Parameters<Context['tools']['register']>[0]

/** Execution context handed to a tool body: call identity, agent, and cancellation. */
export type ToolRunContext = Parameters<ToolDefinition['execute']>[1]

/** Canonical value a tool declares in its output schema. */
export type ToolOutputValue = Parameters<ToolDefinition['output']['render']>[1]

/** Model-facing content blocks a tool's renderer returns. */
export type ToolOutputContent = ReturnType<ToolDefinition['output']['render']>

/** Per-scope filter over inherited tools. */
export type ToolRestriction = Parameters<Context['tools']['restrict']>[0]

declare module '@deepseek-ai/dsh-session' {
  interface SessionEventMap {
    /**
     * The preset a Session is composed from, recorded when the roster selection
     * changes. Declared here because this bundle reads it without depending on
     * `@deepseek-ai/dsh-agent-preset-registry`, whose declaration type this
     * duplicates; identical members merge.
     */
    'agent-preset/selected': { agentPreset: string }
  }
}
