import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { CONFIG_KEYS, resolveConfig } from '../lib/config.js'
import { CHAT_PRESET_ID, CHAT_TOOLS } from '../lib/restrict.js'

/** Package root of this bundle. */
const root = fileURLToPath(new URL('..', import.meta.url))

/**
 * Read one file of the package as text.
 * @param relative - path below the package root.
 * @returns the file text.
 */
function read(relative: string): string {
  return readFileSync(new URL(relative, `file://${root}/`), 'utf8')
}

/** One loader patch entry. */
interface PatchEntry {
  readonly insert?: readonly PatchRow[]
  readonly id?: string
  readonly disabled?: boolean
}

/** One inserted plugin row. */
interface PatchRow {
  readonly id: string
  readonly name: string
  readonly config?: Record<string, unknown>
}

/** One child row of a preset declaration. */
interface PresetChild {
  readonly id: string
  readonly name: string
  readonly config?: Record<string, unknown> | readonly Record<string, unknown>[]
  readonly group?: boolean
  readonly isolate?: Record<string, boolean>
}

/** One locale file. */
interface LocaleFile {
  readonly meta: { readonly title: string; readonly description: string; readonly detail: string }
}

const patch = parse(read('cordis.patch.yml')) as PatchEntry[]
const manifest = JSON.parse(read('package.json')) as Record<string, any>

test('the bundle declares its patch, exports, and runtime files', () => {
  assert.equal(manifest['name'], 'chatdsh')
  assert.equal(manifest['type'], 'module')
  assert.deepEqual(manifest['dsh'], { bundle: { patch: './cordis.patch.yml' } })
  assert.equal(manifest['exports']['.']['default'], './lib/index.js')
  assert.equal(manifest['exports']['.']['types'], './lib/index.d.ts')
  assert.equal(manifest['exports']['./icon'], './icon.svg')
  assert.ok(manifest['exports']['./locale/*.json'])
  for (const file of ['lib', 'cordis.patch.yml', 'locale/*.json', 'docs', 'icon.svg']) {
    assert.ok(manifest['files'].includes(file), `files must ship ${file}`)
  }
  assert.equal(manifest['dependencies']['@pydantic/monty'], '~1.7.0')
  assert.match(String(manifest['engines']['node']), />=22\.18/)
  assert.equal(manifest['engines']['dsh'], '^0.2.2-rc.5')
})

test('the patch only inserts the chat preset and overrides nothing', () => {
  assert.ok(Array.isArray(patch))
  assert.equal(patch.length, 1, 'the patch is one entry')
  for (const entry of patch) {
    assert.ok('insert' in entry, 'every entry is an insert')
    assert.equal('id' in entry, false, 'no row is overridden by id')
    assert.equal('disabled' in entry, false, 'no row is disabled')
  }
})

test('the inserted row declares the Chat preset', () => {
  const row = patch[0]?.insert?.[0]
  assert.notEqual(row, undefined)
  assert.equal(row?.id, 'preset-chat')
  assert.equal(row?.name, '@deepseek-ai/dsh-agent-preset')
  assert.equal(row?.config?.['id'], 'chat')
  assert.equal(row?.config?.['name'], 'Chat')
  assert.match(String(row?.config?.['description']), /Python interpreter/)
  assert.equal(typeof row?.config?.['order'], 'number')
})

test('the preset composition is persona, web, interpreter, compaction', () => {
  const plugins = patch[0]?.insert?.[0]?.config?.['plugins'] as PresetChild[]
  assert.deepEqual(plugins.map(plugin => plugin.id), ['persona', 'tool-web', 'interpreter', 'compaction'])

  const persona = plugins[0]
  const personaConfig = persona?.config as Record<string, unknown> | undefined
  assert.equal(persona?.name, '@deepseek-ai/dsh-persona')
  assert.equal(personaConfig?.['complete'], true, 'the persona replaces the whole system prompt')
  assert.equal(personaConfig?.['includeRuntimeContext'], false)
  assert.match(String(personaConfig?.['prefix']), /run_python/)
  assert.match(String(personaConfig?.['prefix']), /Monty/)

  const web = plugins[1]
  const webConfig = web?.config as Record<string, unknown> | undefined
  assert.equal(web?.name, '@deepseek-ai/dsh-tool-web')
  assert.equal(webConfig?.['fetch'], true)

  const interpreter = plugins[2]
  const interpreterConfig = interpreter?.config as Record<string, unknown> | undefined
  assert.equal(interpreter?.name, 'chatdsh', 'the row resolves this package from the profile')
  for (const key of Object.keys(interpreterConfig ?? {})) {
    assert.ok((CONFIG_KEYS as readonly string[]).includes(key), `interpreter config key ${key} is accepted`)
  }
  assert.doesNotThrow(() => resolveConfig(interpreterConfig))

  const compaction = plugins[3]
  assert.equal(compaction?.group, true)
  assert.deepEqual(compaction?.isolate, { compaction: true, toolResultPruner: true })
  const children = compaction?.config as readonly Record<string, unknown>[]
  assert.deepEqual(children.map(child => child['id']), ['compaction-basic', 'command-compact', 'tool-result-pruner'])
})

test('the narrowed tool set matches the composition', () => {
  const preset = patch[0]?.insert?.[0]?.config
  assert.equal(preset?.['id'], CHAT_PRESET_ID, 'narrowing keys on the declared preset id')
  const plugins = patch[0]?.insert?.[0]?.config?.['plugins'] as PresetChild[]
  const names = plugins.map(plugin => plugin.name)
  assert.ok(names.includes('@deepseek-ai/dsh-tool-web'), 'web_search and web_fetch come from tool-web')
  assert.ok(names.includes('chatdsh'), 'run_python comes from the interpreter row')
  assert.deepEqual([...CHAT_TOOLS].sort(), ['run_python', 'web_fetch', 'web_search'])
})

test('locale files name the package and its detail documents', () => {
  const english = JSON.parse(read('locale/en.json')) as LocaleFile
  const chinese = JSON.parse(read('locale/zh.json')) as LocaleFile
  for (const locale of [english, chinese]) {
    assert.equal(locale.meta.title, 'ChatDSH')
    assert.ok(locale.meta.description.length > 40)
  }
  assert.equal(english.meta.detail, 'docs/DETAIL.md')
  assert.equal(chinese.meta.detail, 'docs/DETAIL.zh.md')
  assert.doesNotThrow(() => readFileSync(new URL(english.meta.detail, `file://${root}/`)))
  assert.doesNotThrow(() => readFileSync(new URL(chinese.meta.detail, `file://${root}/`)))
})

test('the icon is a self-contained SVG inside the accepted size', () => {
  const icon = read('icon.svg')
  assert.match(icon, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="36" height="36" viewBox="0 0 36 36">/)
  for (const forbidden of ['<script', '<text', '<style', 'onload=', 'href=', '<image']) {
    assert.equal(icon.includes(forbidden), false, `the icon must not use ${forbidden}`)
  }
  assert.ok(Buffer.byteLength(icon) < 256 * 1024)
})
