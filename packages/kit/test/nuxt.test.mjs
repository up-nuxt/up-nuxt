import assert from 'node:assert/strict'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadNuxt } from '@nuxt/kit'
import {
  defineNuxtModule,
  defineUpNuxtModule,
  useUpNuxt,
  KIT_PROTOCOL,
  UpNuxtError,
} from '@up-nuxt/kit'

const cwd = fileURLToPath(new URL('./fixtures', import.meta.url))
const provider = join(cwd, 'provider.mjs')
const consumer = join(cwd, 'consumer.mjs')

async function createApp(t, modules, overrides = {}) {
  const app = await loadNuxt({
    cwd,
    ready: false,
    dev: false,
    overrides: { modules, ...overrides },
  })
  t.after(() => app.close())
  return app
}

for (const order of [
  [provider, consumer],
  [consumer, provider],
]) {
  for (const transitive of [false, true]) {
    const first = order[0] === provider ? 'provider' : 'consumer'
    test(`${transitive ? 'transitive' : 'direct'} registration, ${first} first, precedes the real Nuxt scan`, async (t) => {
      const modules = transitive
        ? [
            defineNuxtModule({
              meta: { name: 'test-parent' },
              moduleDependencies: Object.fromEntries(order.map((name) => [name, {}])),
            }),
          ]
        : order
      const app = await createApp(t, modules)
      const imported = []
      app.hook('imports:extend', (entries) => {
        imported.push(...entries.filter((entry) => entry.name === 'useProbe'))
      })
      await app.ready()
      const up = useUpNuxt(app)
      assert.equal(up.phase, 'ready')
      assert.equal(imported.length, 1)
      assert.deepEqual([...up.modules].sort(), ['@up-nuxt/consumer', '@up-nuxt/provider'])
      assert.equal(up.capabilities.require('features:sources')[0].directory, join(cwd, 'extra'))
    })
  }
}

test('Nuxt still owns metadata, options, dependencies and duplicate registration', async (t) => {
  let runs = 0
  let dependencies = 0
  const mod = defineUpNuxtModule({
    name: 'example',
    configKey: 'exampleConfig',
    meta: { version: '0.5.0' },
    defaults: { enabled: true, label: 'default' },
    async moduleDependencies() {
      dependencies++
      return { [provider]: {} }
    },
    setup(options, nuxt, up) {
      runs++
      assert.deepEqual(options, { enabled: false, label: 'inline' })
      assert.equal(useUpNuxt(), useUpNuxt(nuxt))
      up.onReady((reader) => assert.ok(reader.get('features:sources')))
    },
  })
  const meta = await mod.getMeta()
  assert.equal(meta.name, '@up-nuxt/example')
  assert.equal(meta.version, '0.5.0')
  assert.equal(meta.compatibility.nuxt, '^4.7.1')
  const app = await createApp(
    t,
    [
      [mod, { label: 'inline' }],
      [mod, { label: 'inline' }],
    ],
    {
      exampleConfig: { enabled: false },
    },
  )
  await app.ready()
  assert.equal(runs, 1)
  assert.equal(dependencies, 1)
})

test('each instance owns its snapshot, including when a second physical Kit copy participates', async (t) => {
  const dir = await mkdtemp(join(import.meta.dirname, '../node_modules/kit-copy-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await cp(new URL('../dist', import.meta.url), join(dir, 'dist'), { recursive: true })
  await cp(new URL('../package.json', import.meta.url), join(dir, 'package.json'))
  const copy = await import(pathToFileURL(join(dir, 'dist/index.js')).href)
  assert.notEqual(copy.useUpNuxt, useUpNuxt)
  const other = copy.defineUpNuxtModule({
    name: 'other',
    setup(_, nuxt, up) {
      assert.equal(copy.useUpNuxt(nuxt), useUpNuxt(nuxt))
      up.onReady((reader) => assert.equal(reader.require('features:sources')[0].featureId, 'demo'))
    },
  })
  const a = await createApp(t, [provider, other])
  const b = await createApp(t, [defineUpNuxtModule({ name: 'empty', setup() {} })])
  await a.ready()
  await b.ready()
  const first = useUpNuxt(a)
  const second = useUpNuxt(b)
  assert.notEqual(first, second)
  assert.equal(second.capabilities.get('features:sources'), undefined)
  await a.close()
  assert.equal(first.phase, 'closed')
  assert.deepEqual(first.modules, [])
  assert.equal(first.capabilities.get('features:sources'), undefined)
  assert.equal(second.phase, 'ready')
})

test('incompatible copies fail with a protocol diagnostic', async (t) => {
  const app = await createApp(t, [])
  app[Symbol.for('@up-nuxt/kit/context')] = { protocol: KIT_PROTOCOL + 1 }
  assert.throws(
    () => useUpNuxt(app),
    (error) => error instanceof UpNuxtError && error.diagnostic.code === 'INCOMPATIBLE_KIT_VERSION',
  )
})

test('feature metadata is copied, frozen and restricted to the public contract', async (t) => {
  const sources = [
    { featureId: 'shop', scope: 'server', directory: '/shop', layer: 'base', extra: {} },
  ]
  const mod = defineUpNuxtModule({
    name: 'snapshot',
    setup(_, nuxt, up) {
      up.capabilities.provide('features:sources', sources)
      sources[0].featureId = 'changed'
      sources.length = 0
      up.onReady(({ require }) => {
        const snapshot = require('features:sources')
        assert.deepEqual(snapshot, [
          { featureId: 'shop', scope: 'server', directory: '/shop', layer: 'base' },
        ])
        assert.ok(Object.isFrozen(snapshot))
        assert.ok(Object.isFrozen(snapshot[0]))
      })
    },
  })
  const app = await createApp(t, [mod])
  await app.ready()
  assert.equal(useUpNuxt(app).capabilities.provide, undefined)
})

test('setup returning false retracts capabilities and callbacks', async (t) => {
  const skipped = defineUpNuxtModule({
    name: 'skipped',
    setup(_, nuxt, up) {
      up.capabilities.provide('features:sources', [])
      up.onReady(() => assert.fail('skipped callback'))
      return false
    },
  })
  const app = await createApp(t, [skipped, provider])
  await app.ready()
  assert.deepEqual(useUpNuxt(app).modules, ['@up-nuxt/provider'])
})

test('disabled module is absent from the shared registry', async (t) => {
  const disabled = defineUpNuxtModule({
    name: 'disabled',
    configKey: 'disabledProbe',
    setup() {
      assert.fail('disabled setup')
    },
  })
  const app = await createApp(t, [disabled, provider], { disabledProbe: false })
  await app.ready()
  assert.deepEqual(useUpNuxt(app).modules, ['@up-nuxt/provider'])
})

for (const [code, setup] of [
  ['CAPABILITIES_NOT_READY', (up) => up.capabilities.get('features:sources')],
  ['MISSING_CAPABILITY', (up) => up.onReady((reader) => reader.require('features:sources'))],
  [
    'REGISTRATION_CLOSED',
    (up) => up.onReady(() => up.capabilities.provide('features:sources', [])),
  ],
  ['DUPLICATE_CAPABILITY', (up) => up.capabilities.provide('features:sources', [])],
  [
    'INVALID_FEATURE_SOURCES',
    (up) =>
      up.capabilities.provide('features:sources', [
        { featureId: 'shop', scope: 'shared', directory: '/shop' },
      ]),
  ],
]) {
  test(`${code} rejects startup and exposes no partial data`, async (t) => {
    const mod = defineUpNuxtModule({
      name: 'broken',
      setup(_, nuxt, up) {
        setup(up)
      },
    })
    const app = await createApp(
      t,
      ['MISSING_CAPABILITY', 'INVALID_FEATURE_SOURCES'].includes(code) ? [mod] : [provider, mod],
    )
    await assert.rejects(app.ready(), (error) => {
      assert.equal(error.diagnostic.code, code)
      assert.equal(error.diagnostic.module, '@up-nuxt/broken')
      if (code === 'DUPLICATE_CAPABILITY') assert.match(error.message, /@up-nuxt\/provider/)
      return true
    })
    const context = useUpNuxt(app)
    assert.equal(context.phase, 'failed')
    assert.equal(context.diagnostics[0].code, code)
    assert.equal(context.capabilities.get('features:sources'), undefined)
  })
}

test('warnings retain immutable paths and scope, and are released on close', async (t) => {
  const paths = ['first', 'second']
  const mod = defineUpNuxtModule({
    name: 'diagnostics',
    setup(_, nuxt, up) {
      up.warn({ code: 'DEMO_WARNING', message: 'Fixture warning', paths, featureId: 'shop' })
      paths.length = 0
    },
  })
  const app = await createApp(t, [mod])
  await app.ready()
  const context = useUpNuxt(app)
  const [warning] = context.diagnostics
  assert.ok(Object.isFrozen(warning))
  assert.ok(Object.isFrozen(warning.paths))
  assert.deepEqual(warning.paths, ['first', 'second'])
  assert.equal(warning.severity, 'warning')
  assert.equal(warning.module, '@up-nuxt/diagnostics')
  assert.equal(warning.featureId, 'shop')
  await app.close()
  assert.deepEqual(context.diagnostics, [])
})

test('requires a short kebab-case name', () => {
  for (const name of ['', 'MixedCase', 'bad--name', '@up-nuxt/states']) {
    assert.throws(() => defineUpNuxtModule({ name, setup() {} }), /INVALID_MODULE_NAME/)
  }
})
