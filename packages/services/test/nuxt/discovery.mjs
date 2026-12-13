import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { verifyNuxtApp } from './app.mjs'
import { browserExecutable } from '../../../../tooling/test/browser.ts'
import {
  startServer,
  verifyExplicitRuntime,
  verifyNitroDevRestart,
  verifyNitroRuntime,
} from './runtime.mjs'

const project = fileURLToPath(new URL('../..', import.meta.url))
const fixture = join(project, 'test/fixtures/discovery')
const browser = await browserExecutable(process.env.SERVICES_BROWSER)
if (process.argv.includes('--require-browser') && !browser) {
  throw new Error(
    'Chromium is required. Install Chromium or set SERVICES_BROWSER to an executable.',
  )
}
const consumer = await mkdtemp(join(tmpdir(), 'services Nuxt fixture-'))
const modules = join(consumer, 'node_modules')
const installedPackage = join(modules, '@up-nuxt/services')
const nuxt = join(project, 'node_modules/nuxt/bin/nuxt.mjs')

function run(command, { mode = '', failure, env } = {}) {
  const output = spawnSync(process.execPath, [nuxt, command, consumer], {
    cwd: consumer,
    encoding: 'utf8',
    env: { ...process.env, ...env, NUXT_TELEMETRY_DISABLED: '1', SERVICES_FIXTURE_MODE: mode },
    timeout: 60_000,
  })
  if (output.error) throw output.error
  if (failure) {
    assert.notEqual(output.status, 0)
    assert.match(output.stdout + output.stderr, failure)
    return
  }
  assert.equal(output.status, 0, output.stdout + output.stderr)
  return output.stdout + output.stderr
}

function checkTypeProject(name, failure) {
  const compiler = join(project, '../../node_modules/typescript/bin/tsc')
  const output = spawnSync(
    process.execPath,
    [compiler, '--noEmit', '-p', `.nuxt/tsconfig.${name}.json`],
    {
      cwd: consumer,
      encoding: 'utf8',
      timeout: 30_000,
    },
  )
  if (output.error) throw output.error
  const diagnostics = output.stdout + output.stderr
  if (failure) {
    assert.notEqual(output.status, 0)
    assert.match(diagnostics, failure)
  } else assert.equal(output.status, 0, diagnostics)
}

async function sources(directory) {
  const files = await readdir(directory, { recursive: true, withFileTypes: true })
  return Promise.all(
    files
      .filter((file) => file.isFile() && /\.m?js$/.test(file.name))
      .map(async (file) => ({
        name: file.name,
        code: await readFile(join(file.parentPath, file.name), 'utf8'),
      })),
  )
}

async function temporaryFixtureFile(path, contents, exercise) {
  const target = join(consumer, path)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, contents)
  try {
    await exercise()
  } finally {
    await rm(target)
  }
}

try {
  await cp(fixture, consumer, { recursive: true })
  await writeFile(join(consumer, 'package.json'), '{"type":"module","private":true}')
  await mkdir(join(modules, '@up-nuxt'), { recursive: true })
  if (process.env.SERVICES_TEST_PACKAGE) {
    await cp(resolve(process.env.SERVICES_TEST_PACKAGE), installedPackage, { recursive: true })
  } else {
    await symlink(project, installedPackage, 'junction')
  }
  await symlink(
    join(project, 'node_modules/@up-nuxt/kit'),
    join(modules, '@up-nuxt/kit'),
    'junction',
  )
  for (const name of ['nuxt', 'vue', 'vue-tsc', 'typescript']) {
    const base = name === 'nuxt' || name === 'vue' ? project : resolve(project, '../..')
    await symlink(join(base, 'node_modules', name), join(modules, name), 'junction')
  }
  const requireNuxt = createRequire(
    join(await realpath(join(project, 'node_modules/nuxt')), 'package.json'),
  )
  // Generated Nuxt declarations import the host's schema directly.
  await mkdir(join(modules, '@nuxt'), { recursive: true })
  await symlink(
    dirname(requireNuxt.resolve('@nuxt/schema/package.json')),
    join(modules, '@nuxt/schema'),
    'junction',
  )
  await symlink(
    dirname(requireNuxt.resolve('vue-router/package.json')),
    join(modules, 'vue-router'),
    'junction',
  )
  const requireNitro = createRequire(requireNuxt.resolve('@nuxt/nitro-server/package.json'))
  for (const name of ['h3', 'nitropack']) {
    await symlink(
      dirname(requireNitro.resolve(`${name}/package.json`)),
      join(modules, name),
      'junction',
    )
  }
  run('prepare')
  const generated = join(consumer, '.nuxt/services')
  const browserSource = await readFile(join(generated, 'browser.ts'), 'utf8')
  const ssrSource = await readFile(join(generated, 'ssr.ts'), 'utf8')
  const nitroSource = await readFile(join(generated, 'nitro.ts'), 'utf8')
  assert.match(browserSource, /audio\/playback\.client\.ts/)
  assert.match(browserSource, /layer-app\/services\/library\.ts/)
  assert.doesNotMatch(
    browserSource,
    /request-info\.server|backend\/services|layer-server\/services/,
  )
  assert.match(ssrSource, /request-info\.server\.ts/)
  assert.doesNotMatch(ssrSource, /playback\.client|backend\/services|layer-server\/services/)
  assert.match(nitroSource, /backend\/services\/database\.ts/)
  assert.match(nitroSource, /layer-server\/services\/counter\.ts/)
  assert.doesNotMatch(nitroSource, /ui\/services|layer-app\/services/)
  const browserEntry = await readFile(join(generated, 'app-accessors.client.mjs'), 'utf8')
  const ssrEntry = await readFile(join(generated, 'app-accessors.server.mjs'), 'utf8')
  assert.match(browserEntry, /createAudioPlaybackService/)
  assert.doesNotMatch(browserEntry, /useRequestInfoService/)
  assert.match(ssrEntry, /useRequestInfoService/)
  assert.doesNotMatch(ssrEntry, /createAudioPlaybackService/)

  async function checkImports(disabled = false) {
    const app = await readFile(join(consumer, '.nuxt/types/imports.d.ts'), 'utf8')
    const nitro = await readFile(join(consumer, '.nuxt/types/nitro-imports.d.ts'), 'utf8')
    for (const imports of [app, nitro]) {
      if (disabled) assert.doesNotMatch(imports, /\bdefineService\b/)
      else assert.match(imports, /\bdefineService\b/)
      assert.doesNotMatch(imports, /defineLazyService/)
    }
    assert.doesNotMatch(app, /useAliasService|useCounterService/)
    assert.doesNotMatch(nitro, /createAudioPlaybackService/)
    if (disabled) assert.doesNotMatch(app, /useDatabaseService|\bcreateService\b/)
    else assert.match(app, /useDatabaseService/)
    if (disabled)
      assert.doesNotMatch(nitro, /useDatabaseService|useCounterService|\bcreateService\b/)
    else assert.match(nitro, /useDatabaseService/)
  }

  await checkImports()
  run('typecheck')
  assert.equal(await readFile(join(generated, 'browser.ts'), 'utf8'), browserSource)
  console.log('Nuxt prepare, declarations and generated environment types passed.')

  const { createServiceContainer } = await import(
    pathToFileURL(join(installedPackage, 'dist/runtime/core/container.js')).href
  )
  const { registry, bindAccessors } = await import(
    pathToFileURL(join(generated, 'browser.ts')).href
  )
  const container = createServiceContainer(registry)
  const accessors = bindAccessors({
    use: (key) => () => container.use(key),
    create:
      (key) =>
      (...args) =>
        container.create(key, ...args),
  })
  assert.equal(accessors.useDatabaseService().label, 'APP_UNIVERSAL_SENTINEL')
  assert.deepEqual(accessors.createAudioPlaybackService('/track', 2, 'tag'), {
    path: '/track',
    volume: 2,
    tags: ['tag'],
    label: 'APP_BROWSER_ONLY_SENTINEL',
  })
  const fingerprint = accessors.useFingerprintService()
  assert.equal(accessors.useFingerprintService(), fingerprint)
  assert.equal(await fingerprint.generate(), 'FINGERPRINT_SERVICE_SENTINEL')
  await container.dispose()
  console.log('Explicit fixture container binding passed.')

  run('build')
  const client = await sources(join(consumer, '.output/public/_nuxt'))
  const server = await sources(join(consumer, '.output/server/chunks'))
  const clientText = client.map((file) => file.code).join('\n')
  const serverText = server.map((file) => file.code).join('\n')
  assert.match(clientText, /APP_BROWSER_ONLY_SENTINEL/)
  assert.match(clientText, /APP_UNIVERSAL_SENTINEL/)
  assert.doesNotMatch(clientText, /APP_SSR_ONLY_SENTINEL|NITRO_ONLY_SENTINEL|node:async_hooks/)
  assert.match(serverText, /APP_SSR_ONLY_SENTINEL/)
  assert.doesNotMatch(serverText, /APP_BROWSER_ONLY_SENTINEL/)
  assert.match(serverText, /NITRO_ONLY_SENTINEL/)
  assert.match(clientText, /FINGERPRINT_SERVICE_SENTINEL/)
  console.log('Production browser, SSR and Nitro bundle isolation passed.')
  await verifyNitroRuntime(consumer)
  await verifyNuxtApp(consumer, browser)
  await verifyNitroDevRestart(consumer, nuxt)
  const prerenderLog = join(consumer, '.services-prerender.log')
  const prerenderOutput = run('build', {
    mode: 'prerender',
    env: { SERVICES_FIXTURE_LOG: prerenderLog },
  })
  const prerendered = JSON.parse(
    await readFile(join(consumer, '.output/public/api/service-state'), 'utf8'),
  )
  assert.equal(prerendered.count, 1)
  const prerenderEvents = await readFile(prerenderLog, 'utf8')
  assert.match(
    prerenderEvents,
    /SERVICE_FIXTURE:database:initialized[\s\S]*SERVICE_FIXTURE:database:cleanup/,
  )
  assert.equal(prerenderEvents.match(/SERVICE_FIXTURE:database:cleanup/g)?.length, 1)
  assert.match(
    await readFile(join(consumer, '.output/public/other/index.html'), 'utf8'),
    /id="other">0:0</,
  )
  assert.match(prerenderOutput, /APP_FIXTURE:shared-cleaned:/)
  console.log('Nitro prerender closes both the SSR App and Nitro containers.')

  for (const suffix of ['', '.server']) {
    await temporaryFixtureFile(
      `ui/plugins/nitro-access${suffix}.ts`,
      [
        "import { useDatabaseService } from '#up-nuxt/services/nitro'",
        'export default defineNuxtPlugin(() => { useDatabaseService() })',
      ].join('\n'),
      () => {
        run('build', { failure: /(?:resolv(?:e|ing)|missing)[^\n]*#up-nuxt\/services\/nitro/i })
      },
    )
  }
  const wrongClient = 'ui/plugins/wrong-environment.client.ts'
  const wrongServer = 'ui/plugins/wrong-environment.server.ts'
  const wrongClientSource = [
    "import { useService } from '#up-nuxt/services/app/server'",
    "export default defineNuxtPlugin(() => { useService('request-info') })",
  ].join('\n')
  const wrongServerSource = [
    "import { useService } from '#up-nuxt/services/app/client'",
    "export default defineNuxtPlugin(() => { useService('fixture-counter') })",
  ].join('\n')
  for (const [path, content] of [
    [wrongClient, wrongClientSource],
    [wrongServer, wrongServerSource],
  ]) {
    await temporaryFixtureFile(path, content, () => {
      // The ambient module specifiers exist in TypeScript. The Vite target enforces the boundary.
      run('typecheck')
      run('build', {
        failure: /Cannot resolve #up-nuxt\/services\/app\/(client|server) in this environment/,
      })
    })
  }
  for (const [path, content] of [
    [wrongClient, wrongClientSource],
    [wrongServer, wrongServerSource],
  ]) {
    const source = `import { defineNuxtPlugin } from 'nuxt/app'\n${content}`
    await temporaryFixtureFile(path.replace('ui/', 'explicit-ui/'), source, () => {
      run('build', {
        mode: 'disabled-runtime',
        failure: /Cannot resolve #up-nuxt\/services\/app\/(client|server) in this environment/,
      })
    })
  }
  await temporaryFixtureFile(wrongClient, wrongClientSource, async () => {
    await temporaryFixtureFile(wrongServer, wrongServerSource, async () => {
      const dev = await startServer(await realpath(consumer), { dev: nuxt })
      try {
        const ssr = await fetch(dev.url, { signal: AbortSignal.timeout(8000) })
        assert.equal(ssr.status, 500)
        assert.match(
          await ssr.text(),
          /Cannot resolve #up-nuxt\/services\/app\/client in this environment/,
        )
        // Nuxt asks Vite to transform its client plugins in the dev warmup.
        await dev.waitForOutput(
          /Cannot resolve #up-nuxt\/services\/app\/server in this environment/,
        )
      } finally {
        const result = await dev.stop()
        assert.equal(result.code, 0, result.stderr)
      }
    })
  })
  for (const entry of ['app', 'app/client', 'app/server']) {
    await temporaryFixtureFile(
      'backend/api/wrong-environment.get.ts',
      [
        `import { useService } from '#up-nuxt/services/${entry}'`,
        "export default defineEventHandler(() => useService('fixture-counter'))",
      ].join('\n'),
      () => {
        run('build', {
          failure: /Cannot resolve #up-nuxt\/services\/app(?:\/client|\/server)? in Nitro code/,
        })
      },
    )
  }
  console.log(
    'Wrong App entry targets in production and dev, and cross-runtime imports, were rejected.',
  )

  const routeProbe = 'backend/api/audit-context.get.ts'
  function ambientProbe(runtime, argument) {
    return [
      "import { defineEventHandler } from 'h3'",
      'export default defineEventHandler(() => {',
      `  const named: '${runtime}' = useAuditValueService().runtime`,
      `  const generic: '${runtime}' = useService('audit-value').runtime`,
      `  const independent = () => [createAuditValueService(${argument}), createService('audit-value', ${argument})]`,
      '  return { named, generic, independent: typeof independent }',
      '})',
    ].join('\n')
  }
  await temporaryFixtureFile(routeProbe, ambientProbe('app', "'wrong-runtime'"), async () => {
    run('prepare')
    const routes = await readFile(join(consumer, '.nuxt/types/nitro-routes.d.ts'), 'utf8')
    assert.match(routes, /audit-context/)
    checkTypeProject('app')
    checkTypeProject(
      'server',
      /audit-context\.get\.ts.*'"nitro"' is not assignable to type '"app"'/,
    )
    await writeFile(join(consumer, routeProbe), ambientProbe('nitro', '42'))
    checkTypeProject('server')
    checkTypeProject('app', /audit-context\.get\.ts.*'"app"' is not assignable to type '"nitro"'/)
    await writeFile(
      join(consumer, routeProbe),
      ambientProbe('nitro', '42').replace(
        "import { defineEventHandler } from 'h3'",
        [
          "import { defineEventHandler } from 'h3'",
          "import { createAuditValueService, createService, useAuditValueService, useService } from '#up-nuxt/services/nitro'",
        ].join('\n'),
      ),
    )
    checkTypeProject('app')
    checkTypeProject('server')
    await writeFile(join(consumer, routeProbe), ambientProbe('nitro', '42'))
    run('prepare', { mode: 'explicit-service-types' })
    const app = await readFile(join(consumer, '.nuxt/types/imports.d.ts'), 'utf8')
    const nitro = await readFile(join(consumer, '.nuxt/types/nitro-imports.d.ts'), 'utf8')
    assert.doesNotMatch(
      app + nitro,
      /\bconst (?:useAuditValueService|createAuditValueService|useService|createService):/,
    )
    assert.match(
      nitro,
      /export \{[^\n]*useAuditValueService[^\n]*\} from '#up-nuxt\/services\/nitro'/,
    )
    for (const context of ['app', 'server']) {
      checkTypeProject(context, /audit-context\.get\.ts.*Cannot find name 'useAuditValueService'/)
    }
  })
  console.log(
    'SVC-005 reproduced in real Nuxt App and server TypeScript projects. Explicit Nitro imports passed in both.',
  )

  await temporaryFixtureFile(
    'ui/composables/conflict.ts',
    'export function useDatabaseService() {}',
    () => {
      run('prepare', { failure: /Nuxt App auto-import "useDatabaseService"/ })
    },
  )
  await temporaryFixtureFile(
    'ui/utils/conflict.ts',
    'export function createFingerprintService() {}',
    () => {
      run('prepare', { failure: /Nuxt App auto-import "createFingerprintService"/ })
    },
  )
  await temporaryFixtureFile(
    'backend/utils/conflict.ts',
    'export function useDatabaseService() {}',
    () => {
      run('prepare', { failure: /Nitro auto-import "useDatabaseService"/ })
    },
  )
  run('prepare', { mode: 'third-party', failure: /Nuxt App auto-import "useDatabaseService"/ })
  run('prepare', {
    mode: 'nitro-priority-collision',
    failure: /Nitro auto-import "useDatabaseService" from "fixture-third-party"/,
  })
  await temporaryFixtureFile(
    'layers/catalog/layer-app/services/database.ts',
    'throw new Error("never evaluate")',
    () => {
      run('prepare', { failure: /Duplicate Nuxt App service ID "database"/ })
    },
  )
  await temporaryFixtureFile('ui/services/invalid.ts', 'export default { invalid: true }\n', () => {
    run('typecheck', {
      failure:
        /\.nuxt\/services\/browser\.ts.*Property '\[serviceFactory\]' is missing in type '\{ invalid: boolean; \}'/,
    })
  })
  await temporaryFixtureFile(
    'ui/services/dependent.ts',
    [
      "import type { BrowserAccessors } from '#up-nuxt/services/app-types'",
      "import { defineService } from '@up-nuxt/services/runtime'",
      'declare const services: BrowserAccessors',
      "const definition: ReturnType<typeof defineService<() => 'APP_UNIVERSAL_SENTINEL'>> = defineService(() => services.useDatabaseService().label)",
      'export default definition',
    ].join('\n'),
    () => run('typecheck'),
  )
  await temporaryFixtureFile(
    'ui/services/recursive.ts',
    [
      "import type { BrowserAccessors } from '#up-nuxt/services/app-types'",
      'declare const services: BrowserAccessors',
      'export default defineService(() => services.useRecursiveService())',
    ].join('\n'),
    async () => {
      run('typecheck', {
        failure:
          /circular|implicitly has type 'any'|referenced directly or indirectly|not callable|does not exist on type 'never'/,
      })
      await writeFile(
        join(consumer, 'ui/services/recursive.ts'),
        [
          "import type { BrowserAccessors } from '#up-nuxt/services/app-types'",
          "import { defineService } from '@up-nuxt/services/runtime'",
          'declare const services: BrowserAccessors',
          'const definition: ReturnType<typeof defineService<() => number>> = defineService((): number => services.useRecursiveService())',
          'export default definition',
        ].join('\n'),
      )
      run('typecheck')
    },
  )
  run('prepare', { mode: 'disabled' })
  await checkImports(true)
  console.log(
    'Auto-import collisions, invalid definitions, circular type diagnostics and disabled auto-imports passed.',
  )
  run('typecheck', { mode: 'disabled-runtime' })
  run('build', { mode: 'disabled-runtime' })
  await verifyExplicitRuntime(consumer)
} finally {
  await rm(consumer, { recursive: true, force: true })
}
