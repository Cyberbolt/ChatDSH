import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Monty, MontyRuntimeError } from '@pydantic/monty'
import { IMPORTABLE_MODULES, MONTY_BASELINE_VERSION } from '../lib/monty-subset.js'

/**
 * Read the version of the installed Monty package.
 * @returns the `version` field of its package.json.
 */
function installedVersion(): string {
  const manifest = new URL('../node_modules/@pydantic/monty/package.json', import.meta.url)
  const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { version?: unknown }
  return typeof parsed.version === 'string' ? parsed.version : ''
}

test('the prompt baseline still describes the installed Monty release', () => {
  const version = installedVersion()
  const minor = (value: string): string => value.split('.').slice(0, 2).join('.')
  assert.equal(
    minor(version),
    minor(MONTY_BASELINE_VERSION),
    `Monty is ${version} but the prompt describes ${MONTY_BASELINE_VERSION}: re-check src/monty-subset.ts (importable modules and missing constructs), src/tool.ts, and the docs against the installed release, then move MONTY_BASELINE_VERSION and the dependency pin together`,
  )
})

test('every module the description promises imports', async t => {
  const pool = await Monty.create({ minProcesses: 0, maxProcesses: 1, requestTimeout: 30 })
  const session = await pool.checkout({ scriptName: 'run_python.py', typeCheck: true, typeCheckFormat: 'concise' })
  t.after(async () => {
    await session.close()
    await pool.close()
  })

  for (const module of IMPORTABLE_MODULES) {
    try {
      await session.feedRun(`import ${module}`, { printCallback: () => {} })
    } catch (error) {
      assert.fail(`the description promises ${module}, but importing it failed: ${String(error)}`)
    }
  }
})

test('modules the description leaves out stay unavailable', async t => {
  const pool = await Monty.create({ minProcesses: 0, maxProcesses: 1, requestTimeout: 30 })
  const session = await pool.checkout({ scriptName: 'run_python.py' })
  t.after(async () => {
    await session.close()
    await pool.close()
  })

  // A sample of common CPython modules the prompt must not promise; the
  // type check is skipped so the failure is the run-time one the model sees.
  const absent = ['enum', 'io', 'logging', 'operator', 'string', 'types', 'typing_extensions', 'numpy']
  for (const module of absent) {
    await assert.rejects(
      () => session.feedRun(`import ${module}`, { skipTypeCheck: true, printCallback: () => {} }),
      (error: unknown) => {
        assert.ok(error instanceof MontyRuntimeError, `${module} must fail at run time`)
        assert.equal(error.exception.typeName, 'ModuleNotFoundError', `${module} must be missing`)
        return true
      },
    )
  }
})
