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
import { appendFileSync } from 'node:fs';
/** Tools a Chat session may call: the preset's own three. */
export const CHAT_TOOLS = Object.freeze(['web_search', 'web_fetch', 'run_python']);
/** This preset's identity in the roster. */
export const CHAT_PRESET_ID = 'chat';
/** The tool that exists only in a Chat agent's view; it identifies the preset. */
const MARKER_TOOL = 'run_python';
/** The filter handed to `ctx.tools.restrict()`. */
const FILTER = { allow: CHAT_TOOLS };
/** Diagnostic log path, written only when `CHATDSH_DEBUG=1`. */
const DEBUG_LOG = '/tmp/chatdsh-debug.log';
/**
 * Record one diagnostic line when the author asked for them.
 *
 * The narrowing path has no model-visible surface, so a silent failure would be
 * invisible in a running Host whose stdout no one reads. Setting
 * `CHATDSH_DEBUG=1` in the Host environment turns this into a file trail; it is
 * off by default and never affects the plugin.
 * @param message - line to record.
 */
function debug(message) {
    if (process.env['CHATDSH_DEBUG'] !== '1')
        return;
    try {
        appendFileSync(DEBUG_LOG, `${new Date().toISOString()} ${message}\n`);
    }
    catch {
        // Diagnostics never affect the plugin.
    }
}
/**
 * Apply the narrowest restriction the tool registry accepts.
 *
 * The allow list is both the strongest and the most future-proof filter: a
 * tool registered by a bundle installed later is inherited and therefore also
 * excluded. It fails when a name is not visible (a composition that drifted),
 * so the fallback denies every global tool instead of leaking all of them.
 * @param tools - the tool registry as seen from the agent's scope.
 * @returns the restriction disposer.
 */
function narrow(tools) {
    try {
        return tools.restrict(FILTER);
    }
    catch (error) {
        const deny = tools.schemas()
            .map(schema => schema.name)
            .filter(name => !CHAT_TOOLS.includes(name));
        debug(`allow list refused (${String(error?.message)}); denying ${deny.length} global tools instead`);
        if (deny.length === 0)
            throw error;
        return tools.restrict({ deny });
    }
}
/**
 * Read the tool names one agent can see.
 * @param tools - the tool registry service.
 * @param agent - the agent whose scope is read (the agent object is its scope key).
 * @returns the visible tool names, or undefined when the registry refuses.
 */
function visibleToolNames(tools, agent) {
    try {
        return tools.schemas(agent).map(schema => schema.name);
    }
    catch (error) {
        debug(`cannot read the visible tools of an agent: ${String(error?.message)}`);
        return undefined;
    }
}
/**
 * Install the per-agent narrowing listeners.
 *
 * A restriction lives on the agent context, so it lifts with the agent; its
 * disposer is also tracked here so unloading the preset removes it early and
 * so switching that agent to another preset lifts it.
 * @param ctx - the preset-scope Cordis context.
 * @returns nothing; the listeners live as long as the preset scope.
 */
export function installToolRestriction(ctx) {
    /** Narrowing in force per agent id. */
    const applied = new Map();
    debug('installToolRestriction: registering global listeners');
    ctx.effect(() => () => {
        for (const dispose of applied.values()) {
            try {
                dispose();
            }
            catch (error) {
                ctx.logger.warn(`chatdsh: releasing a tool restriction failed: ${String(error?.message)}`);
            }
        }
        applied.clear();
    }, 'chatdsh.tool-restrictions');
    /**
     * Narrow one live agent, replacing any restriction already in force.
     * @param agent - the live agent.
     * @param reason - why narrowing was requested, for the debug trail.
     * @returns promise settling after the dependent scope is live.
     */
    async function narrowAgent(agent, reason) {
        const agentId = String(agent.id);
        try {
            const fiber = agent.ctx.inject(['tools'], scope => {
                scope.effect(() => {
                    const dispose = narrow(scope.tools);
                    const after = scope.tools.schemas(agent).map(schema => schema.name);
                    debug(`agent ${agentId}: narrowed (${reason}); before-check after=${after.length} [${after.join(',')}]`);
                    return dispose;
                }, 'chatdsh.tool-restriction');
            });
            const previous = applied.get(agentId);
            applied.set(agentId, () => { void fiber.dispose(); });
            // Awaiting the dependent fiber settles the restriction before the serial
            // creation dispatch lets the agent's first step start.
            await fiber;
            // The replaced restriction can go once the new one is live.
            try {
                previous?.();
            }
            catch {
                // Already disposed.
            }
        }
        catch (error) {
            // Never veto agent creation: a preset whose composition drifted (a tool
            // row missing, a renamed tool) must still produce a working session.
            debug(`agent ${agentId}: narrowing FAILED (${reason}): ${String(error?.stack ?? error)}`);
            ctx.logger.warn(`chatdsh: cannot narrow tools for this agent: ${String(error?.message)}`);
        }
    }
    // Case 1: the agent is created with the Chat composition already bound.
    ctx.effect(() => ctx.on('agent/created', async ({ agent }) => {
        const registry = ctx.get('tools');
        if (registry === undefined)
            return undefined;
        const visible = visibleToolNames(registry, agent);
        if (visible === undefined || !visible.includes(MARKER_TOOL)) {
            debug(`agent ${String(agent.id)}: created with ${visible?.length ?? '?'} tools; not a Chat agent`);
            return undefined;
        }
        debug(`agent ${String(agent.id)}: created with Chat composition (${visible.length} tools)`);
        await narrowAgent(agent, 'agent/created');
        return undefined;
    }, { global: true }), 'chatdsh.agent-created');
    // Case 2: a blank session is switched to Chat before its first turn.
    ctx.effect(() => ctx.on('session/event', (session, event) => {
        if (event.type !== 'agent-preset/selected')
            return;
        const agentPreset = event.data?.agentPreset;
        const agents = ctx.get('agents');
        const agent = agents?.get(session.id);
        if (agent === undefined)
            return;
        const agentId = String(agent.id);
        if (agentPreset !== CHAT_PRESET_ID) {
            // A still-blank session may switch away again; lift the restriction.
            const previous = applied.get(agentId);
            if (previous === undefined)
                return;
            applied.delete(agentId);
            try {
                previous();
            }
            catch {
                // Already disposed.
            }
            debug(`agent ${agentId}: switched to preset "${String(agentPreset)}"; restriction lifted`);
            return;
        }
        debug(`agent ${agentId}: preset selected (${String(agentPreset)})`);
        void narrowAgent(agent, 'agent-preset/selected');
    }, { global: true }), 'chatdsh.preset-selected');
    ctx.effect(() => ctx.on('agent/disposed', ({ agent }) => {
        applied.delete(String(agent.id));
    }, { global: true }), 'chatdsh.agent-disposed');
}
//# sourceMappingURL=restrict.js.map