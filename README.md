# ChatDSH

An optional **Chat** preset for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness): a question-answering session with web access and a sandboxed Python interpreter, and nothing else.

ChatDSH adds no workspace, no filesystem tools, no shell, and no third-party plugin tools. It does not change the shipped presets, the default preset, permissions, the sandbox, or the working directory — installing it only puts one more preset on the roster, and removing it takes that preset away again.

## Install

Requirements: DSH `0.2.2-rc.5` or newer (`engines.dsh`), Node.js 22.18 or newer, and one of macOS (arm64/x64), Linux (x64/arm64, glibc or musl), or Windows (x64). The Python interpreter ships as platform packages, so `npm install` selects the right one automatically; it is pinned to Monty `1.7.x` because the model's instructions describe that release's module set and syntax.

From the repository:

```sh
npm install          # installs the interpreter; `prepare` compiles src/ to lib/
```

Then install the bundle into your profile — **Plugins → Add plugin** with this directory, or from an agent session:

```
plugin_manager  action: install_bundle  target: /absolute/path/to/ChatDSH
```

The bundle appears in **Plugins** and `Chat` joins the preset roster of every new session. No DSH restart is needed.

## The Chat preset

| Row | What it contributes |
|---|---|
| Persona | A complete system prompt: answer questions, use the web, use Python for computation. It replaces the deployment persona and every tool-instruction section. |
| `tool-web` | `web_search` and `web_fetch`. |
| Interpreter | `run_python`, a type-checked Python interpreter running on Monty. |
| Compaction | History compaction, `/compact`, and tool-result pruning, as in the standard preset. |

Everything else is absent on purpose: no `bash`/`pwsh`, no `read`/`write`/`edit`/`glob`/`grep`, no skills, no subagents, no planning, no goal, no todo list, no `ask_user_question`. Tools that other installed bundles register at Host level are narrowed away per agent too, so a Chat agent sees exactly those three tools — whether the session was created with Chat already selected or switched to Chat on the new-session composer (see `docs/DETAIL.md`).

Sessions that select any other preset are untouched: the narrowing is per agent, created by the Chat preset's own scope.

## `run_python`

```
run_python(code: string) -> text
```

Python runs inside a Monty worker process, not in the Host:

- **State persists between calls** of one session: variables, functions, classes, and imports stay available. Each call is the next statement of a REPL, so build a computation up instead of repeating it.
- **`/work` is the session's private temporary directory** and its working directory: `open('notes.txt', 'w')` writes `/work/notes.txt`, `pathlib`, `csv`, and `json` see the same files. Files survive between calls and are deleted when the session ends.
- **Monty, not CPython.** The interpreter is a [Monty](https://pydantic.dev/docs/monty/) sandbox — a Python 3.14 subset. Its standard-library modules are exactly: `annotationlib`, `asyncio`, `base64`, `binascii`, `bisect`, `collections`, `colorsys`, `copy`, `csv`, `dataclasses`, `datetime`, `decimal`, `fnmatch`, `functools`, `hashlib`, `itertools`, `json`, `keyword`, `math`, `os`, `os.path`, `pathlib`, `posixpath`, `random`, `re`, `stat`, `statistics`, `sys`, `time`, `tomllib`, `typing`, `unicodedata`. Other standard-library modules raise `ModuleNotFoundError`, as do third-party packages; there is no network, no `pip`, no subprocess, and no access to the rest of the filesystem. A `.py` file written under `/work` imports by module name, and that import is cached, so re-running edited source means `exec(open('/work/helpers.py').read())`.
- **Type checked before it runs.** Every snippet goes through the `ty` checker bundled with Monty. A rejected snippet does not execute, and the diagnostics (`run_python.py:line:column: error[rule] …`) go back to the model to fix. The checker cannot see names created at run time — `exec`, attributes assigned outside `__init__`, `from __future__ import annotations` — so a rejection that is only about such names or imports, or that is a warning-level advisory, is retried without the check and still runs.
- **Monty 1.7's parser rejects a few constructs** the model may reach for: generator functions (`yield`), method decorators (`@classmethod`, `@staticmethod`, `@property`), `super()`, metaclasses, exception groups (`except*`), PEP 695 type aliases, `async for`, and `@=`. Comprehensions, generator expressions, `async`/`await`, `match`, and dataclasses work; the tool names the construct when one of the others is tried.
- **Output**: printed text is returned as-is, a trailing expression on a `[result]` line, and a call that prints nothing and returns `None` answers `(no output)`.
- **Failures** return a Python traceback and leave the session usable. A call stopped for exceeding the execution or memory budget says so; a worker that had to be killed is replaced on the next call, which then reports that variables and imports were lost while `/work` was kept.

Per-call budgets default to 30 s of execution, 256 MiB of memory, and 100 000 characters of output. Override them in the preset declaration (or a profile patch overriding the `interpreter` row):

```yaml
- id: preset-chat
  name: '@deepseek-ai/dsh-agent-preset'
  config:
    id: chat
    order: 5
    plugins:
      # … persona and tool-web unchanged …
      - id: interpreter
        name: chatdsh
        config:
          feedTimeoutSeconds: 60
          maxMemoryBytes: 536870912
```

Accepted keys: `maxMemoryBytes`, `feedTimeoutSeconds`, `requestTimeoutSeconds`, `maxOutputChars`, `maxProcesses`, `checkoutTimeoutSeconds`, `staleTempDirMaxAgeHours`. Each must be a positive finite number; counts must be integers. Overriding a row's config replaces the complete config, so restate the fields you keep.

## What stays the same

- The shipped presets, their order, and the default preset.
- Permission presets and their selector: a Chat session still shows one, but it has no tool that reaches a permission gate — Python runs in Monty's own sandbox.
- The working directory and the `Current working directory: …` line of the system prompt. It is a Host-level section no preset can remove, and no Chat tool can act on it.
- Every other installed bundle, its rows, and its settings.

Known residual: a bundle that registers tools on an agent's own context (rather than at Host level) is outside the reach of `ctx.tools.restrict()`. None of the bundles installed here do that today; if one starts to, its tools will appear in Chat sessions too.

## Uninstall

**Plugins → remove**, or:

```
plugin_manager  action: remove_bundle  target: chatdsh
```

The `chat` preset disappears from the roster, the profile returns to its previous composition, and any live Python worker is stopped with the preset. Sessions that already selected Chat keep their transcript; new sessions no longer offer the preset.

## Development

Written in TypeScript with `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, and `verbatimModuleSyntax`; compiled by `tsc` to ESM in `lib/`. The build output is committed, because a profile links the checkout and never builds it — run `npm run build` after changing `src/`.

```sh
npm install          # also runs `prepare` → npm run build
npm run build        # src/ → lib/ (JS + declarations + source maps)
npm run typecheck    # sources and tests, no emit
npm test             # builds, then node --test over the TypeScript suite
npm pack --dry-run
```

Tests import the built `lib/`, so they exercise exactly what a profile loads. They need Node 22.18+ (type stripping); the suite covers config validation, Python value formatting, the patch and manifest, the Monty subset facts against the installed release, and real interpreter sessions (state, `/work`, type checking, failures, limits, teardown).

Source layout: `src/interpreter.ts` owns the worker pool, type checking, and per-session state, `src/tool.ts` the model-facing definition, `src/monty-subset.ts` the subset facts that definition and the tests share, `src/restrict.ts` the per-agent tool narrowing, `src/format.ts` the Python value rendering, `src/config.ts` the row config, and `src/contracts.ts` derives the Harness contract types from the published packages (development dependencies only — at run time they resolve from the DSH installation).

CI runs the suite on Node 22.18 and 24, type-checks, and fails when `lib/` is out of date with `src/`.

A preset row is loaded by the preset registry, not by the profile plugin list, so DSH does not hot-swap its modules: a change to `src/` becomes live after a DSH restart (`dsh_reload` reports those modules as `unmanaged-plugin`). Set `CHATDSH_DEBUG=1` in the Host environment to record tool narrowing to `/tmp/chatdsh-debug.log`, which is otherwise silent.

The Chinese documentation is [README.zh.md](README.zh.md); the bundle's detail page is `docs/DETAIL.md`.

## License

MIT.
