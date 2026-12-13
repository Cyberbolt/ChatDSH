/**
 * What the model is told about the interpreter, in one place.
 *
 * Monty implements a deliberately small subset of Python, so the model-facing
 * contract has to name that subset instead of presenting the sandbox as
 * CPython. The facts below were verified against the installed
 * `@pydantic/monty` release, and `test/monty-subset.test.ts` re-checks them
 * against the real runtime: an upgrade that changes the module set or starts
 * accepting one of the missing constructs fails that test rather than silently
 * leaving the description wrong.
 *
 * Keep this module free of imports: it is plain data, read while the preset
 * activates, before anything native is loaded.
 * @module chatdsh/monty-subset
 */
/**
 * The Monty release these facts describe; the dependency is pinned to it.
 *
 * Monty's own documentation covers newer, unreleased behaviour, so the prompt
 * follows the runtime rather than the published pages.
 */
export const MONTY_BASELINE_VERSION = '1.7.0';
/**
 * Standard-library modules the sandbox can import, as printed in the tool
 * description. `os.path` is a submodule and `posixpath` its alias, but both are
 * importable names, so they are listed separately. Anything absent from this
 * list raises `ModuleNotFoundError`.
 */
export const IMPORTABLE_MODULES = Object.freeze([
    'annotationlib',
    'asyncio',
    'base64',
    'binascii',
    'bisect',
    'collections',
    'colorsys',
    'copy',
    'csv',
    'dataclasses',
    'datetime',
    'decimal',
    'fnmatch',
    'functools',
    'hashlib',
    'itertools',
    'json',
    'keyword',
    'math',
    'os',
    'os.path',
    'pathlib',
    'posixpath',
    'random',
    're',
    'stat',
    'statistics',
    'sys',
    'time',
    'tomllib',
    'typing',
    'unicodedata',
]);
/**
 * Python constructs Monty 1.7 cannot run. They are either rejected by the
 * parser (a `NotImplementedError` naming the construct) or absent builtins
 * (`super()`), and all of them are common enough that a model writing
 * ordinary Python would otherwise spend a round trip discovering them.
 */
export const MONTY_MISSING_CONSTRUCTS = Object.freeze([
    'generator functions (yield)',
    'method decorators (@classmethod, @staticmethod, @property)',
    'super()',
    'metaclasses',
    'exception groups (except*)',
    'PEP 695 type aliases',
    'async for',
    '@=',
]);
/**
 * Type-check errors that may describe dynamically created names rather than
 * mistakes: a snippet rejected only for these is re-run without the type
 * check, because Monty's stubs cannot see what `exec`, an attribute assignment
 * outside `__init__`, or `from __future__ import annotations` will define.
 * `call-non-callable` belongs here because it is what a rejected decorator or
 * dynamically assigned callable reports next.
 *
 * Every other error rule (wrong argument types, wrong return types, syntax
 * errors, …) is a real error and keeps the snippet from running. Diagnostics
 * rendered at warning severity never block a snippet either — see the
 * interpreter — since ty advisories such as `unused-awaitable` or
 * `unused-type-ignore-comment` describe style, not broken code.
 */
export const TYPE_CHECK_FALLBACK_RULES = Object.freeze([
    'call-non-callable',
    'import-not-found',
    'unresolved-attribute',
    'unresolved-reference',
]);
//# sourceMappingURL=monty-subset.js.map