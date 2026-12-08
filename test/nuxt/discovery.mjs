import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const project = fileURLToPath(new URL('../..', import.meta.url))
const fixture = join(project, 'test/fixtures/discovery')
const consumer = await mkdtemp(join(tmpdir(), 'services Nuxt fixture-'))
const modules = join(consumer, 'node_modules')
const installedPackage = join(modules, '@up-nuxt/services')
const nuxt = join(project, 'node_modules/nuxt/bin/nuxt.mjs')

function run(command, { mode = '', failure } = {}) {
  const output = spawnSync(process.execPath, [nuxt, command, consumer], {
    cwd: consumer,
    encoding: 'utf8',
    env: { ...process.env, NUXT_TELEMETRY_DISABLED: '1', SERVICES_FIXTURE_MODE: mode },
    timeout: 60_000,
  })
  if (output.error) throw output.error
  if (failure) {
    assert.notEqual(output.status, 0)
    assert.match(output.stdout + output.stderr, failure)
    return
  }
  assert.equal(output.status, 0, output.stdout + output.stderr)
}

async function sources(directory) {
  const files = await readdir(directory, { recursive: true, withFileTypes: true })
  return Promise.all(files.filter(file => file.isFile() && /\.m?js$/.test(file.name)).map(async file => ({
    name: file.name,
    code: await readFile(join(file.parentPath, file.name), 'utf8'),
  })))
}

async function temporaryFixtureFile(path, contents, exercise) {
  const target = join(consumer, path)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, contents)
  try {
    await exercise()
  }
  finally {
    await rm(target)
  }
}

try {
  await cp(fixture, consumer, { recursive: true })
  await writeFile(join(consumer, 'package.json'), '{"type":"module","private":true}')
  await mkdir(join(modules, '@up-nuxt'), { recursive: true })
  if (process.env.SERVICES_TEST_PACKAGE) {
    await cp(resolve(process.env.SERVICES_TEST_PACKAGE), installedPackage, { recursive: true })
  }
  else {
    await symlink(project, installedPackage, 'junction')
  }
  for (const name of ['@nuxt', 'nuxt', 'vue', 'vue-tsc', 'typescript']) {
    await symlink(join(project, 'node_modules', name), join(modules, name), 'junction')
  }
  run('prepare')
  const generated = join(consumer, '.nuxt/services')
  const browserSource = await readFile(join(generated, 'browser.ts'), 'utf8')
  const ssrSource = await readFile(join(generated, 'ssr.ts'), 'utf8')
  const nitroSource = await readFile(join(generated, 'nitro.ts'), 'utf8')
  assert.match(browserSource, /audio\/playback\.client\.ts/)
  assert.match(browserSource, /layer-app\/services\/library\.ts/)
  assert.doesNotMatch(browserSource, /request-info\.server|backend\/services|layer-server\/services|lib\/fingerprint/)
  assert.match(ssrSource, /request-info\.server\.ts/)
  assert.doesNotMatch(ssrSource, /playback\.client|backend\/services|layer-server\/services/)
  assert.match(nitroSource, /backend\/services\/database\.ts/)
  assert.match(nitroSource, /layer-server\/services\/counter\.ts/)
  assert.doesNotMatch(nitroSource, /ui\/services|layer-app\/services/)

  async function checkImports(disabled = false) {
    for (const file of ['types/imports.d.ts', 'types/nitro-imports.d.ts']) {
      const imports = await readFile(join(consumer, '.nuxt', file), 'utf8')
      if (disabled) assert.doesNotMatch(imports, /defineLazyService|defineService/)
      else assert.match(imports, /defineLazyService/)
      assert.doesNotMatch(imports, /useDatabaseService|createAudioPlaybackService|useCounterService/)
    }
  }

  await checkImports()
  run('typecheck')
  assert.equal(await readFile(join(generated, 'browser.ts'), 'utf8'), browserSource)
  console.log('Nuxt prepare, declarations and generated environment types passed.')

  const { createServiceContainer } = await import(pathToFileURL(join(installedPackage, 'dist/runtime/core/container.js')).href)
  const { registry, bindAccessors } = await import(pathToFileURL(join(generated, 'browser.ts')).href)
  const container = createServiceContainer(registry)
  const accessors = bindAccessors({
    use: key => () => container.use(key),
    create: key => (...args) => container.create(key, ...args),
  })
  assert.equal(accessors.useDatabaseService().label, 'APP_UNIVERSAL_SENTINEL')
  assert.deepEqual(accessors.createAudioPlaybackService('/track', 2, 'tag'), {
    path: '/track', volume: 2, tags: ['tag'], label: 'APP_BROWSER_ONLY_SENTINEL',
  })
  assert.equal(await accessors.useFingerprintService(), 'LAZY_IMPLEMENTATION_SENTINEL')
  await container.dispose()
  console.log('Explicit fixture container binding passed.')

  run('build')
  const client = await sources(join(consumer, '.output/public/_nuxt'))
  const server = await sources(join(consumer, '.output/server/chunks'))
  const clientText = client.map(file => file.code).join('\n')
  const serverText = server.map(file => file.code).join('\n')
  assert.match(clientText, /APP_BROWSER_ONLY_SENTINEL/)
  assert.match(clientText, /APP_UNIVERSAL_SENTINEL/)
  assert.doesNotMatch(clientText, /APP_SSR_ONLY_SENTINEL|NITRO_ONLY_SENTINEL/)
  assert.match(serverText, /APP_SSR_ONLY_SENTINEL/)
  assert.doesNotMatch(serverText, /APP_BROWSER_ONLY_SENTINEL/)
  assert.match(serverText, /NITRO_ONLY_SENTINEL/)
  const lazy = client.find(file => file.code.includes('LAZY_IMPLEMENTATION_SENTINEL'))
  assert.ok(lazy)
  assert.ok(client.some(file => file.name !== lazy.name && file.code.includes(lazy.name)))
  assert.doesNotMatch(lazy.code, /APP_UNIVERSAL_SENTINEL|APP_BROWSER_ONLY_SENTINEL/)
  console.log('Production browser, SSR and Nitro bundle isolation and lazy chunks passed.')

  await temporaryFixtureFile('ui/composables/conflict.ts', 'export function useDatabaseService() {}', () => {
    run('prepare', { failure: /Nuxt App auto-import "useDatabaseService"/ })
  })
  await temporaryFixtureFile('ui/utils/conflict.ts', 'export function createFingerprintService() {}', () => {
    run('prepare', { failure: /Nuxt App auto-import "createFingerprintService"/ })
  })
  await temporaryFixtureFile('backend/utils/conflict.ts', 'export function useDatabaseService() {}', () => {
    run('prepare', { failure: /Nitro auto-import "useDatabaseService"/ })
  })
  run('prepare', { mode: 'third-party', failure: /Nuxt App auto-import "useDatabaseService"/ })
  await temporaryFixtureFile('layers/catalog/layer-app/services/database.ts', 'throw new Error("never evaluate")', () => {
    run('prepare', { failure: /Duplicate Nuxt App service ID "database"/ })
  })
  await temporaryFixtureFile('ui/services/invalid.ts', 'export default { invalid: true }\n', () => {
    run('typecheck', { failure: /not assignable to type 'Definition'/ })
  })
  await temporaryFixtureFile('ui/services/dependent.ts', [
    "import type { BrowserAccessors } from '#up-nuxt/services/app-types'",
    "import { defineService } from '@up-nuxt/services/runtime'",
    'declare const services: BrowserAccessors',
    "const definition: ReturnType<typeof defineService<() => 'APP_UNIVERSAL_SENTINEL'>> = defineService(() => services.useDatabaseService().label)",
    'export default definition',
  ].join('\n'), () => run('typecheck'))
  await temporaryFixtureFile('ui/services/recursive.ts', [
    "import type { BrowserAccessors } from '#up-nuxt/services/app-types'",
    'declare const services: BrowserAccessors',
    'export default defineService(() => services.useRecursiveService())',
  ].join('\n'), async () => {
    run('typecheck', { failure: /circular|implicitly has type 'any'|referenced directly or indirectly|not callable|does not exist on type 'never'/ })
    await writeFile(join(consumer, 'ui/services/recursive.ts'), [
      "import type { BrowserAccessors } from '#up-nuxt/services/app-types'",
      "import { defineService } from '@up-nuxt/services/runtime'",
      'declare const services: BrowserAccessors',
      'const definition: ReturnType<typeof defineService<() => number>> = defineService((): number => services.useRecursiveService())',
      'export default definition',
    ].join('\n'))
    run('typecheck')
  })
  run('prepare', { mode: 'disabled' })
  await checkImports(true)
  console.log('Auto-import collisions, invalid definitions, circular type diagnostics and disabled auto-imports passed.')
}
finally {
  await rm(consumer, { recursive: true, force: true })
}
