# ChatDSH

This bundle inserts one agent preset into the roster: **Chat**. It adds no Host row, overrides nothing, and disables nothing, so a profile behaves exactly as before until a session selects Chat, and uninstalling the bundle removes the preset again.

## What a Chat session gets

| Row | Contribution |
|---|---|
| Persona | A complete system prompt: a question-answering assistant with no workspace, using the web and a Python interpreter. It replaces the deployment persona and every tool-instruction section. |
| `tool-web` | `web_search` and `web_fetch`. |
| Interpreter | `run_python`, a type-checked Python interpreter running on Monty, scoped to this preset. |
| Compaction | History compaction, `/compact`, and tool-result pruning, as in the standard preset. |

Everything else is absent on purpose: no filesystem tools, no shell, no skills, no subagents, no planning, no goal, no todo list, no `ask_user_question`. Tools registered by other installed bundles are also narrowed away per agent, which is why a Chat agent sees exactly those three tools even in a profile full of plugins.

## How the session keeps only three tools

A preset mounts what it wants, but it cannot stop Host-level rows from registering tools that every agent inherits. ChatDSH narrows each of its agents with `ctx.tools.restrict()` on the agent's own context, and it does so whichever way the agent acquired the preset:

- an agent created with Chat already bound (a resumed session, or a create request that carries the preset) is narrowed while `agent/created` runs, before its first step;
- a blank session switched to Chat on the new-session composer is recomposed in place by the preset registry, so the recorded `agent-preset/selected` event is the signal and the restriction is applied then.

Switching a still-blank session to another preset lifts the restriction again, and it always lifts with the agent.

## `run_python`

Code runs inside a Monty worker, a separate process that ships with the interpreter. State persists between calls of one session — variables, functions, and imports stay available — and each session gets a private temporary directory mounted at `/work`, which is also the working directory. Files under `/work` survive between calls and are deleted when the session ends.

The interpreter is Monty, a Python 3.14 subset rather than CPython, and the model-facing description says so. The dependency is pinned to Monty `1.7.x`: `src/monty-subset.ts` holds the facts the description repeats — the standard-library modules it can import (`annotationlib`, `asyncio`, `base64`, `binascii`, `bisect`, `collections`, `colorsys`, `copy`, `csv`, `dataclasses`, `datetime`, `decimal`, `fnmatch`, `functools`, `hashlib`, `itertools`, `json`, `keyword`, `math`, `os`, `os.path`, `pathlib`, `posixpath`, `random`, `re`, `stat`, `statistics`, `sys`, `time`, `tomllib`, `typing`, `unicodedata`) and the constructs the parser rejects (generator functions, method decorators, `super()`, metaclasses, exception groups, PEP 695 type aliases, `async for`, `@=`). Other standard-library modules and third-party packages raise `ModuleNotFoundError`; `pip`, the network, subprocesses, and the host filesystem are not available. Python files written under `/work` import by module name and stay cached, which is why the description offers `exec(open(...).read())` for re-running edited source.

Each checkout enables Monty's type checker (`typeCheck: true`, concise diagnostics), so every snippet is checked before it runs. A rejected snippet does not execute: the model reads `run_python.py:line:column: error[rule] …` and fixes the reported line instead of paying for a runtime failure. The stubs only know what the source declares, so a rejection made up solely of `unresolved-reference`, `unresolved-attribute`, `import-not-found`, or `call-non-callable` is retried with `skipTypeCheck: true` — names created by `exec`, attributes assigned outside `__init__`, and `from __future__ import annotations` then run as they would in CPython. A block that carries only warnings (ty's `unused-awaitable`, `unused-type-ignore-comment`, …) is retried the same way, because a warning must never keep working code from running. Any error-level rule outside that list keeps the snippet unexecuted. A parser rejection is answered with the construct's name instead of a bare `NotImplementedError`.

Printed text comes back as-is; a trailing expression comes back on a `[result]` line. Failures return a Python traceback and leave the session state usable. A call that exceeds the execution or memory budget is stopped and says so; a worker that has to be killed (a hard deadline, a crash) is replaced on the next call, which then tells the model that variables and imports were lost while `/work` was kept. Abandoning a call for any other reason drops that session's interpreter the same way.

`test/monty-subset.test.ts` checks the module list and the pinned version against the installed release, so an interpreter upgrade fails the suite until the description and this page move with it.

Budgets default to 30 s of execution, 256 MiB of memory, and 100 000 characters of output per call; the row's config in the preset declaration overrides them.

## What does not change

The shipped presets and the default preset, the permission presets and their selector, the sandbox policy, the working directory, and every other installed bundle. A Chat conversation still has a working directory and a permission selector in the UI; it has no tool that could use them. Tools another bundle registers on its own agent context are outside the reach of a preset — see the README for what remains visible in that case.

## Uninstalling

Remove the bundle in **Plugins** (or with `plugin_manager` `remove_bundle`). The `chat` preset disappears from the roster and the profile is back to its previous composition; no cleanup is needed. Any live Python worker is stopped when the preset unmounts.
