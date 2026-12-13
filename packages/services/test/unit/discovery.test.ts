import { link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceRoot } from '../../src/build/discovery.js'
import {
  checkImportCollisions,
  discoverServices,
  identifyService,
  serviceRegistries,
} from '../../src/build/discovery.js'
import { generateRegistry, importSpecifier } from '../../src/build/generation.js'

let workspace: string

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'services-discovery-'))
})
afterEach(async () => {
  await rm(workspace, { recursive: true, force: true })
})

function root(scope: ServiceRoot['scope'], name: string) {
  return { scope, directory: join(workspace, name, 'services') }
}

async function file(path: string) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, 'throw new Error("discovery must never evaluate this file")\n')
}

describe('service discovery', () => {
  it('accepts empty projects', async () => {
    const services = await discoverServices([root('app', 'app'), root('nitro', 'server')])
    expect(serviceRegistries(services)).toEqual({ browser: [], ssr: [], nitro: [] })
  })

  it('scans configured roots recursively, filters files and returns stable snapshots', async () => {
    const app = root('app', 'custom application')
    const nitro = root('nitro', 'backend')
    const layer = root('app', 'layer/app')
    const paths = [
      join(app.directory, 'zeta.ts'),
      join(app.directory, 'audio/playback.client.ts'),
      join(app.directory, 'request-info.server.ts'),
      join(nitro.directory, 'storage/index.ts'),
      join(layer.directory, 'music-brainz.ts'),
      join(app.directory, 'types.d.ts'),
      join(app.directory, 'types.d.mts'),
      join(app.directory, 'javascript.js'),
      join(app.directory, 'typescript.mts'),
      join(app.directory, 'ignored.test.ts'),
      join(app.directory, 'ignored.spec.client.ts'),
      join(app.directory, 'ignored.ts'),
      join(app.directory, '__tests__/test.ts'),
      join(app.directory, '.hidden/file.ts'),
      join(app.directory, 'node_modules/package/service.ts'),
    ]
    await Promise.all(paths.map(file))
    const roots = [app, nitro, layer]
    const ignore = (path: string) => path === join(app.directory, 'ignored.ts')
    const services = await discoverServices(roots, ignore)

    expect(await discoverServices(roots.toReversed(), ignore)).toEqual(services)
    expect(services.map((service) => [service.id, service.environment])).toEqual([
      ['audio.playback', 'browser'],
      ['music-brainz', 'app'],
      ['request-info', 'ssr'],
      ['storage.index', 'nitro'],
      ['zeta', 'app'],
    ])
    const registries = serviceRegistries(services)
    expect(registries.browser.map((service) => service.id)).toEqual([
      'audio.playback',
      'music-brainz',
      'zeta',
    ])
    expect(registries.ssr.map((service) => service.id)).toEqual([
      'music-brainz',
      'request-info',
      'zeta',
    ])
    expect(registries.nitro.map((service) => service.id)).toEqual(['storage.index'])
    expect(Object.isFrozen(registries)).toBe(true)
    expect(Object.isFrozen(registries.browser)).toBe(true)
    expect(Object.isFrozen(services[0])).toBe(true)
  })

  it('deduplicates physical roots reached via configuration aliases', async () => {
    const app = root('app', 'app')
    await file(join(app.directory, 'example.ts'))
    await symlink(dirname(app.directory), join(workspace, 'alias'), 'junction')
    expect(await discoverServices([app, root('app', 'alias')])).toHaveLength(1)
    await expect(discoverServices([app, root('nitro', 'alias')])).rejects.toThrow(
      'both Nuxt App and Nitro',
    )
  })

  it('rejects symlinked service roots, files and recursive directories', async () => {
    const app = root('app', 'app')
    const real = root('app', 'real')
    await file(join(real.directory, 'profile.ts'))
    await mkdir(dirname(app.directory))
    await symlink(real.directory, app.directory, 'junction')
    await expect(discoverServices([app])).rejects.toThrow('real directory')
    await symlink(join(real.directory, 'profile.ts'), join(real.directory, 'alias.ts'), 'file')
    await expect(discoverServices([real])).rejects.toThrow('Symbolic links')
    await rm(join(real.directory, 'alias.ts'))
    await symlink(real.directory, join(real.directory, 'loop'), 'junction')
    await expect(discoverServices([real])).rejects.toThrow('Symbolic links')
  })

  it('rejects duplicated physical files and overlapping roots', async () => {
    const app = root('app', 'app')
    const service = join(app.directory, 'child/services/actual.ts')
    await file(service)
    await expect(
      discoverServices([app, { scope: 'app', directory: dirname(service) }]),
    ).rejects.toThrow('Duplicate physical service files')
    await link(service, join(app.directory, 'alias.ts'))
    await expect(discoverServices([app])).rejects.toThrow('Duplicate physical service files')
  })

  it('diagnoses invalid case and punctuation instead of normalizing it', async () => {
    const app = root('app', 'app')
    await file(join(app.directory, 'Audio/playback.ts'))
    await expect(discoverServices([app])).rejects.toThrow('Invalid service path')
  })
})

describe('naming and registry conflicts', () => {
  it.each([
    ['database.ts', 'database', 'Database', 'app'],
    ['music-brainz.ts', 'music-brainz', 'MusicBrainz', 'app'],
    ['storage/local.ts', 'storage.local', 'StorageLocal', 'app'],
    ['audio/playback.client.ts', 'audio.playback', 'AudioPlayback', 'browser'],
    ['request-info.server.ts', 'request-info', 'RequestInfo', 'ssr'],
    ['index.ts', 'index', 'Index', 'app'],
  ])('derives names from %s', (file, id, accessor, environment) => {
    expect(identifyService('app', file, file.split('/'))).toMatchObject({
      id,
      environment,
      useName: `use${accessor}Service`,
      createName: `create${accessor}Service`,
    })
  })

  it.each([
    'foo_bar.ts',
    '2sound.ts',
    'start--end.ts',
    'special.name.ts',
    'test-/index.ts',
    'a/Bad.ts',
  ])('rejects invalid service paths such as %s', (file) =>
    expect(() => identifyService('app', file, file.split('/'))).toThrow('Invalid service path'),
  )

  it('allows the same ID in Nitro and Nuxt App', () => {
    const app = identifyService('app', '/app/logger.ts', ['logger.ts'])
    const nitro = identifyService('nitro', '/server/logger.ts', ['logger.ts'])
    expect(serviceRegistries([app, nitro])).toEqual({ browser: [app], ssr: [app], nitro: [nitro] })
    expect(() => identifyService('nitro', 'logger.server.ts', ['logger.server.ts'])).toThrow(
      'only supported in App',
    )
  })

  it.each([
    ['audio.ts', 'audio.client.ts'],
    ['audio.client.ts', 'audio.server.ts'],
    ['audio.ts', 'audio.ts'],
  ])('rejects duplicate App IDs for %s and %s', (first, second) => {
    const entries = ['', 'layer'].map((prefix, index) => {
      const name = index === 0 ? first : second
      return identifyService('app', `${prefix}/app/${name}`, [name])
    })
    expect(() => serviceRegistries(entries)).toThrow('Duplicate Nuxt App service ID "audio"')
  })

  it.each(['app', 'nitro'] as const)(
    'rejects different %s IDs with identical generated names',
    (scope) => {
      const files = ['foo-bar.ts', 'foo/bar.ts']
      expect(() =>
        serviceRegistries(files.map((path) => identifyService(scope, path, path.split('/')))),
      ).toThrow('accessor "useFooBarService" collides')
    },
  )

  it('diagnoses aliases to reserved imports and allows type-only names', () => {
    const reserved = new Map([
      ['useXService', '/services/x.ts'],
      ['defineService', '/runtime/index.js'],
    ])
    checkImportCollisions(
      reserved,
      [{ name: 'useXService', from: 'types', type: true }],
      'Nuxt App',
    )
    checkImportCollisions(
      reserved,
      [{ name: 'defineService', from: '/runtime/index.js' }],
      'Nuxt App',
    )
    expect(() =>
      checkImportCollisions(
        reserved,
        [{ name: 'arbitrary', as: 'useXService', from: '/utils/foo.ts' }],
        'Nitro',
      ),
    ).toThrow('Nitro auto-import "useXService"')
    expect(() =>
      checkImportCollisions(
        reserved,
        [{ name: 'createService', as: 'defineService', from: '/runtime/index.js' }],
        'Nitro',
      ),
    ).toThrow('Nitro auto-import "defineService"')
  })
})

describe('registry generation', () => {
  it('emits deterministic static imports and typed accessor metadata', () => {
    const app = identifyService('app', join(workspace, 'app services/search.ts'), ['search.ts'])
    const definition = join(workspace, 'library/runtime/core/definition.js')
    const container = join(workspace, 'library/runtime/core/container.js')
    const output = generateRegistry([app], { definitions: definition, container })
    expect(generateRegistry([app], { definitions: definition, container })).toBe(output)
    expect(output).toContain(
      `import service0 from ${JSON.stringify(app.file.split(sep).join('/'))}`,
    )
    expect(output).toContain('} satisfies Record<string, Definition>)')
    expect(output).toContain('useSearchService: binding.use("search")')
    expect(output).toContain("{ name: 'useSearchService', id: 'search', operation: 'use' }")
    expect(output).not.toContain('import(')
  })

  it('escapes specifiers and rejects bundler query and fragment separators', () => {
    const target = join(workspace, 'space "quoted"/service.ts')
    expect(JSON.parse(importSpecifier(target))).toBe(target.split(sep).join('/'))
    for (const suffix of ['a#b', 'a?b'])
      expect(() => importSpecifier(join(workspace, suffix, 'service.ts'))).toThrow(
        'Cannot generate a portable import',
      )
  })
})
