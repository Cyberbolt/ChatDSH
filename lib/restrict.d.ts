/**
 * Tool narrowing for Chat sessions.
 *
 * A preset can mount the tools it wants, but it cannot stop Host-level rows
 * from registering tools that every agent then inherits: another installed
 * bundle's tools appear in a Chat session exactly like in a standard one.
 * `ctx.tools.restrict()` is the framework's answer — it removes inherited
 * tools from one agent's view while leaving their registration, presentation,
 * and execution untouched for every other agent, and it is the weakest
 * extension point that can hide a capability.
 *
 * Three rules decide how this is wired:
 *
 * 1. The restriction must be compiled on the *agent's* context. A restriction
 *    created in the preset's own scope would name the preset's own layer, which
 *    is outside the set of names a restriction may address, and it would apply
 *    to every agent of the preset rather than to one agent's disposition.
 * 2. An agent context does not expose services it does not itself declare.
 *    `agent.ctx.tools` therefore throws "cannot get property 'tools' without
 *    inject"; `agent.ctx.inject(['tools'], scope => …)` opens a dependent scope
 *    that does declare it, which is the supported way to work on a live agent
 *    from outside it.
 * 3. A Chat agent can appear in two ways, and both are covered:
 *    - created with the preset already bound (a resumed session, or a create
 *      request that carries the preset) — seen on `agent/created`, where the
 *      agent's visible tool set already contains `run_python`;
 *    - created blank under the default preset, then switched on the
 *      new-session composer before its first turn — `presets.select()`
 *      recomposes the live agent and records `agent-preset/selected`, so the
 *      switch itself is the signal. A scope-filtered listener registered in the
 *      preset's own mount never sees either case for the first agent of a
 *      freshly created session, so both listeners are registered `global: true`
 *      and identify their agents from the session record and the visible tool
 *      set rather than from event scoping.
 *
 * The switch case also lifts the restriction again: selecting a different
 * preset on a still-blank session recomposes that agent in place.
 * @module chatdsh/restrict
 */
import type { Context } from '@deepseek-ai/cordis';
/** Tools a Chat session may call: the preset's own three. */
export declare const CHAT_TOOLS: readonly ["web_search", "web_fetch", "run_python"];
/** One tool name a Chat session may call. */
export type ChatTool = (typeof CHAT_TOOLS)[number];
/** This preset's identity in the roster. */
export declare const CHAT_PRESET_ID = "chat";
/**
 * Install the per-agent narrowing listeners.
 *
 * A restriction lives on the agent context, so it lifts with the agent; its
 * disposer is also tracked here so unloading the preset removes it early and
 * so switching that agent to another preset lifts it.
 * @param ctx - the preset-scope Cordis context.
 * @returns nothing; the listeners live as long as the preset scope.
 */
export declare function installToolRestriction(ctx: Context): void;
//# sourceMappingURL=restrict.d.ts.map