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
export {};
//# sourceMappingURL=contracts.js.map