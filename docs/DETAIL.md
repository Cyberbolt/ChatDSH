# ChatDSH

This bundle inserts one agent preset into the roster: **Chat**. It adds no Host row, overrides nothing, and disables nothing, so a profile behaves exactly as before until a session selects Chat, and uninstalling the bundle removes the preset again.

## What a Chat session gets

| Row | Contribution |
|---|---|
| Persona | A complete system prompt: a question-answering assistant with no workspace, using the web and a Python interpreter. It replaces the deployment persona and every tool-instruction section. |
| `tool-web` | `web_search` and `web_fetch`. |
| Interpreter | `run_python`, a sandboxed Python interpreter scoped to this preset. |
| Compaction | History compaction, `/compact`, and tool-result pruning, as in the standard preset. |

Everything else is absent on purpose: no filesystem tools, no shell, no skills, no subagents, no planning, no goal, no todo list, no `ask_user_question`. Tools registered by other installed bundles are also narrowed away per agent, which is why a Chat agent sees exactly those three tools even in a profile full of plugins.

## How the session keeps only three tools

A preset mounts what it wants, but it cannot stop Host-level rows from registering tools that every agent inherits. ChatDSH narrows each of its agents with `ctx.tools.restrict()` on the agent's own context, and it does so whichever way the agent acquired the preset:

- an agent created with Chat already bound (a resumed session, or a create request that carries the preset) is narrowed while `agent/created` runs, before its first step;
- a blank session switched to Chat on the new-session composer is recomposed in place by the preset registry, so the recorded `agent-preset/selected` event is the signal and the restriction is applied then.

Switching a still-blank session to another preset lifts the restriction again, and it always lifts with the agent.

## `run_python`

Code runs inside a Monty worker, a separate process that ships with the interpreter. State persists between calls of one session — variables, functions, and imports stay available — and each session gets a private temporary directory mounted at `/work`, which is also the working directory. Files under `/work` survive between calls and are deleted when the session ends.

The interpreter is Python, not CPython: a large part of the standard library is available (`json`, `re`, `math`, `statistics`, `collections`, `itertools`, `functools`, `datetime`, `pathlib`, `csv`, `hashlib`, `base64`, `typing`, and more), while third-party packages, `pip`, the network, subprocesses, and the host filesystem are not. That is the point of Chat: code is useful without a machine to damage.

Printed text comes back as-is; a trailing expression comes back on a `[result]` line. Failures return a Python traceback and leave the session state usable. A call that exceeds the execution or memory budget is stopped and says so; a worker that has to be killed (a hard deadline, a crash) is replaced on the next call, which then tells the model that variables and imports were lost while `/work` was kept. Abandoning a call for any other reason drops that session's interpreter the same way.

Budgets default to 30 s of execution, 256 MiB of memory, and 100 000 characters of output per call; the row's config in the preset declaration overrides them.

## What does not change

The shipped presets and the default preset, the permission presets and their selector, the sandbox policy, the working directory, and every other installed bundle. A Chat conversation still has a working directory and a permission selector in the UI; it has no tool that could use them. Tools another bundle registers on its own agent context are outside the reach of a preset — see the README for what remains visible in that case.

## Uninstalling

Remove the bundle in **Plugins** (or with `plugin_manager` `remove_bundle`). The `chat` preset disappears from the roster and the profile is back to its previous composition; no cleanup is needed. Any live Python worker is stopped when the preset unmounts.
