import type { NuxtModule } from '@nuxt/schema'
import {
  addImports,
  addNitroPlugin,
  addServerTemplate,
  addTemplate,
  addTypeTemplate,
  createIsIgnored,
  createResolver,
  defineNuxtModule,
  getLayerDirectories,
  getNitroVersion,
} from '@nuxt/kit'
import { join } from 'node:path'
import type { DiscoveredService, ImportEntry } from './build/discovery.js'
import { checkImportCollisions, discoverServices, serviceRegistries } from './build/discovery.js'
import {
  generateAppTypes,
  generateNitroAccessors,
  generateNitroPlugin,
  generateNitroTypes,
  generateRegistry,
  nitroAccessorNames,
  nitroAccessorsId,
  nitroRegistryId,
} from './build/generation.js'

type Options = Record<string, never>

function reservedNames(services: readonly DiscoveredService[], definitionSource: string) {
  const names = new Map([['defineService', definitionSource]])
  for (const { useName, createName, file } of services) {
    names.set(useName, file)
    names.set(createName, file)
  }
  return names
}

const module: NuxtModule<Options> = defineNuxtModule<Options>({
  meta: {
    name: '@up-nuxt/services',
    compatibility: { nuxt: '^4.7.1' },
  },
  async setup(_options, nuxt) {
    if (getNitroVersion(nuxt) !== 2) {
      throw new Error('[@up-nuxt/services] This release requires the Nuxt Nitro 2 integration.')
    }
    const { resolve } = createResolver(import.meta.url)
    const services = await discoverServices(getLayerDirectories(nuxt).flatMap(dirs => [
      { directory: join(dirs.app, 'services'), scope: 'app' },
      { directory: join(dirs.server, 'services'), scope: 'nitro' },
    ]), createIsIgnored(nuxt))
    const registries = serviceRegistries(services)
    const types = {
      definitions: resolve('./runtime/core/definition.js'),
      container: resolve('./runtime/core/container.js'),
    }

    for (const environment of ['browser', 'ssr', 'nitro'] as const) {
      const filename = `services/${environment}.ts`
      const contents = generateRegistry(registries[environment], types)
      addTemplate({ filename, write: true, getContents: () => contents })
    }

    const source = resolve('./runtime/index.js')
    const adapter = resolve('./runtime/nitro/adapter.js')
    // Nitro dev externalizes physical files in buildDir. The plugin belongs in Nitro's VFS.
    const plugin = resolve(nuxt.options.buildDir, 'services/nitro-plugin.mjs')
    addServerTemplate({
      filename: plugin,
      getContents: () => generateNitroPlugin(adapter),
    })
    addNitroPlugin({ nitro2: plugin })
    addServerTemplate({
      filename: nitroRegistryId,
      // Nitro's virtual module is JavaScript and does not rely on TypeScript transforms in buildDir.
      getContents: () => generateRegistry(registries.nitro),
    })
    addServerTemplate({
      filename: nitroAccessorsId,
      getContents: () => generateNitroAccessors(registries.nitro, source, adapter),
    })
    addTypeTemplate({
      filename: 'types/services-app.d.ts',
      write: true,
      getContents: generateAppTypes,
    }, { nuxt: true })
    addTypeTemplate({
      filename: 'types/services-nitro.d.ts',
      write: true,
      getContents: () => generateNitroTypes(registries.nitro, source, types.definitions),
    // Nuxt's App type checker follows typed route declarations into server source.
    // Only the explicit module's types are referenced there; runtime resolution stays in Nitro.
    }, { nitro: true, nuxt: true })

    const definition = { name: 'defineService', from: source }

    if (nuxt.options.imports.autoImport !== false) {
      const reserved = reservedNames(services.filter(service => service.environment !== 'nitro'), source)
      nuxt.hook('imports:extend', imports => checkImportCollisions(reserved, imports, 'Nuxt App'))
      nuxt.hook('imports:context', async (context) => {
        checkImportCollisions(reserved, await context.getImports(), 'Nuxt App')
        // Also check the final merged imports, including modules registered after this one.
        nuxt.hook('app:templatesGenerated', async () => checkImportCollisions(reserved, await context.getImports(), 'Nuxt App'))
      })
      addImports(definition)
    }

    const reserved = reservedNames(registries.nitro, nitroAccessorsId)
    const names = nitroAccessorNames(registries.nitro)
    for (const name of names) {
      if (!reserved.has(name)) reserved.set(name, nitroAccessorsId)
    }
    nuxt.hook('nitro:config', (config) => {
      // Configured plugins come before Nitro's scanned App and layer plugins.
      config.plugins = [plugin, ...(config.plugins ?? []).filter(path => path !== plugin)]
      // Kit's addServerImports initializes imports even when explicitly set to false.
      if (config.imports === false || config.imports?.autoImport === false) return
      config.imports ??= {}
      config.imports.imports ??= []
      checkImportCollisions(reserved, config.imports.imports, 'Nitro', nitroAccessorsId)
      const existing = new Set(config.imports.imports.filter(entry => !entry.type && !entry.disabled && entry.from === nitroAccessorsId
        && (!entry.as || entry.as === entry.name)).map(entry => entry.name))
      config.imports.imports.push(...names.filter(name => !existing.has(name)).map(name => ({ name, from: nitroAccessorsId })))
    })
    nuxt.hook('nitro:init', async (nitro) => {
      // Nuxt's portable Nitro fallback leaves these Unimport fields untyped.
      const options = nitro.options as { imports?: false | { autoImport?: boolean } }
      const imports = nitro.unimport as {
        getImports(): Promise<ImportEntry[]>
        getInternalContext(): { staticImports: ImportEntry[], dynamicImports: ImportEntry[] }
      } | undefined
      if (options.imports && options.imports.autoImport !== false && imports) {
        const resolved = await imports.getImports()
        const { staticImports, dynamicImports } = imports.getInternalContext()
        // Check the original candidates too, before Unimport's priority rules hide a collision.
        checkImportCollisions(reserved, [...staticImports, ...dynamicImports, ...resolved], 'Nitro', nitroAccessorsId)
      }
    })
  },
})

export default module
