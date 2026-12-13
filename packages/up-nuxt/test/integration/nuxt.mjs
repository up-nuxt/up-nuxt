import assert from 'node:assert/strict'
import { cp, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadNuxt } from 'nuxt/kit'
import { useUpNuxt } from '@up-nuxt/kit'

const root = fileURLToPath(new URL('../..', import.meta.url))
const cwd = join(root, 'test/fixtures/app')
const consumerModule = join(cwd, 'node_modules/up-nuxt')
await mkdir(consumerModule, { recursive: true })
for (const file of ['package.json', 'dist']) {
  await cp(join(root, file), join(consumerModule, file), { recursive: true })
}

async function check(overrides, expected, verify) {
  const nuxt = await loadNuxt({
    cwd,
    dev: false,
    overrides: { modules: ['up-nuxt'], ...overrides },
  })
  try {
    const installed = nuxt.options._installedModules
      .map((mod) => mod.meta.name)
      .filter((name) => name?.startsWith('@up-nuxt/'))
    assert.deepEqual(installed.sort(), expected.map((key) => `@up-nuxt/${key}`).sort())
    if (installed.length) {
      const context = useUpNuxt(nuxt)
      assert.equal(context.phase, 'ready')
      assert.deepEqual([...context.modules].sort(), installed)
      assert.equal(context.capabilities.get('features:sources'), undefined)
    }
    verify?.(nuxt.options)
  } finally {
    await nuxt.close()
  }
}

const keys = ['features', 'states', 'services']
test('zero config enables the original three modules', () => check({}, keys))

for (let mask = 0; mask < 8; mask++) {
  const enabled = keys.filter((_, index) => mask & (1 << index))
  const up = Object.fromEntries(keys.map((key) => [key, enabled.includes(key)]))
  test(`explicit selection: ${enabled.join(', ') || 'none'}`, () => check({ up }, enabled))
}

test('disabled parent registers no children', () => check({ up: false }, []))
test('minimal is opt-in including empty option objects', () =>
  check({ up: { preset: 'minimal', states: {}, services: true } }, ['states', 'services']))
test('inline preset is resolved before child modules', () =>
  check({ modules: [['up-nuxt', { preset: 'minimal' }]] }, []))

for (const modules of [
  ['up-nuxt', '@up-nuxt/features'],
  ['@up-nuxt/features', 'up-nuxt'],
]) {
  test(`single installation and config precedence: ${modules.join(', ')}`, () =>
    check(
      {
        modules,
        feature: { components: { prefix: true, autoImport: false } },
        up: { preset: 'minimal', features: { components: { prefix: false } } },
      },
      ['features'],
      (options) => {
        assert.deepEqual(options.feature.components, { autoImport: false, prefix: false })
      },
    ))
}

test('supports projects with srcDir at the root by disabling the overlapping app feature root', () =>
  check({ srcDir: '.', up: { features: { roots: { app: false } } } }, keys))

test('disabling a managed module leaves an explicit standalone installation alone', () =>
  check({ modules: ['up-nuxt', '@up-nuxt/states'], up: { preset: 'minimal', states: false } }, [
    'states',
  ]))
