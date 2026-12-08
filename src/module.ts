import type { NuxtModule } from '@nuxt/schema'
import {
  addImports,
  addServerTemplate,
  addTemplate,
  addTypeTemplate,
  createIsIgnored,
  createResolver,
  defineNuxtModule,
  getLayerDirectories,
} from '@nuxt/kit'
import { join } from 'node:path'
import type { DiscoveredService, ImportEntry } from './build/discovery.js'
import { checkImportCollisions, discoverServices, serviceRegistries } from './build/discovery.js'
import { generateAppTypes, generateNitroTypes, generateRegistry } from './build/generation.js'

type Options = Record<string, never>

function reservedNames(services: readonly DiscoveredService[], definitionSource: string) {
  const names = new Map([['defineService', definitionSource], ['defineLazyService', definitionSource]])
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

    addServerTemplate({
      filename: '#up-nuxt/services/nitro',
      // Nitro's virtual module is JavaScript and does not rely on TypeScript transforms in buildDir.
      getContents: () => generateRegistry(registries.nitro),
    })
    addTypeTemplate({
      filename: 'types/services-app.d.ts',
      write: true,
      getContents: generateAppTypes,
    }, { nuxt: true })
    addTypeTemplate({
      filename: 'types/services-nitro.d.ts',
      write: true,
      getContents: generateNitroTypes,
    }, { nitro: true })

    const source = resolve('./runtime/index.js')
    const definitions = [{ name: 'defineService', from: source }, { name: 'defineLazyService', from: source }]

    if (nuxt.options.imports.autoImport !== false) {
      const reserved = reservedNames(services.filter(service => service.environment !== 'nitro'), source)
      nuxt.hook('imports:extend', imports => checkImportCollisions(reserved, imports, 'Nuxt App'))
      nuxt.hook('imports:context', async (context) => {
        checkImportCollisions(reserved, await context.getImports(), 'Nuxt App')
        // Also check the final merged imports, including modules registered after this one.
        nuxt.hook('app:templatesGenerated', async () => checkImportCollisions(reserved, await context.getImports(), 'Nuxt App'))
      })
      addImports(definitions)
    }

    const reserved = reservedNames(registries.nitro, source)
    nuxt.hook('nitro:config', (config) => {
      // Kit's addServerImports initializes imports even when explicitly set to false.
      if (config.imports === false || config.imports?.autoImport === false) return
      config.imports ??= {}
      config.imports.imports ??= []
      checkImportCollisions(reserved, config.imports.imports, 'Nitro')
      config.imports.imports.push(...definitions)
    })
    nuxt.hook('nitro:init', async (nitro) => {
      // Nuxt's portable Nitro fallback leaves these Unimport fields untyped.
      const options = nitro.options as { imports?: false | { autoImport?: boolean } }
      const imports = nitro.unimport as { getImports(): Promise<ImportEntry[]> } | undefined
      if (options.imports && options.imports.autoImport !== false && imports) {
        checkImportCollisions(reserved, await imports.getImports(), 'Nitro')
      }
    })
  },
})

export default module
