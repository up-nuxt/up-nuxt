import type { NuxtModule } from '@up-nuxt/kit'
import {
  addImports,
  addNitroPlugin,
  addPluginTemplate,
  addServerTemplate,
  addTemplate,
  addTypeTemplate,
  addVitePlugin,
  createIsIgnored,
  createResolver,
  defineUpNuxtModule,
  getLayerDirectories,
  getNitroVersion,
} from '@up-nuxt/kit'
import { join } from 'node:path'
import type { DiscoveredService, ImportEntry } from './build/discovery.js'
import { checkImportCollisions, discoverServices, serviceRegistries } from './build/discovery.js'
import {
  accessorNames,
  appAccessorsId,
  generateAccessors,
  generateAccessorTypes,
  generateAppPlugin,
  generateAppTypes,
  generateNitroPlugin,
  importSpecifier,
  generateRegistry,
  nitroAccessorsId,
  nitroRegistryId,
} from './build/generation.js'

export type ModuleOptions = Record<string, never>

function reservedNames(services: readonly DiscoveredService[], definitionSource: string) {
  const names = new Map([['defineService', definitionSource]])
  for (const { useName, createName, file } of services) {
    names.set(useName, file)
    names.set(createName, file)
  }
  return names
}

const module: NuxtModule<ModuleOptions> = defineUpNuxtModule<ModuleOptions>({
  name: 'services',
  async setup(_options, nuxt) {
    if (getNitroVersion(nuxt) !== 2) {
      throw new Error('[@up-nuxt/services] This release requires the Nuxt Nitro 2 integration.')
    }
    const { resolve } = createResolver(import.meta.url)
    const services = await discoverServices(
      getLayerDirectories(nuxt).flatMap((dirs) => [
        { directory: join(dirs.app, 'services'), scope: 'app' },
        { directory: join(dirs.server, 'services'), scope: 'nitro' },
      ]),
      createIsIgnored(nuxt),
    )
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
    const appServices = services.filter((service) => service.environment !== 'nitro')
    const appAdapter = resolve('./runtime/app/adapter.js')
    const response = resolve('./runtime/app/response.js')
    const appAccessors = addTemplate({
      filename: 'services/app-accessors.mjs',
      write: true,
      getContents: () => generateAccessors(appServices, source, appAdapter, 'App'),
    })
    addTemplate({
      filename: 'services/app-accessors.d.mts',
      write: true,
      getContents: () => `export * from '${appAccessorsId}'\n`,
    })
    const appEntries = {
      client: addTemplate({
        filename: 'services/app-accessors.client.mjs',
        write: true,
        getContents: () =>
          `export { ${accessorNames(registries.browser).join(', ')} } from './app-accessors.mjs'\n`,
      }),
      server: addTemplate({
        filename: 'services/app-accessors.server.mjs',
        write: true,
        getContents: () =>
          `export { ${accessorNames(registries.ssr).join(', ')} } from './app-accessors.mjs'\n`,
      }),
    }
    addVitePlugin({
      name: '@up-nuxt/services:app-accessors',
      enforce: 'pre',
      resolveId(id) {
        if (id === appAccessorsId) return appAccessors.dst
        if (id === nitroAccessorsId)
          this.error(`Cannot resolve ${id} in Nuxt App code. This entry is for Nitro only.`)
        const side =
          id === `${appAccessorsId}/client`
            ? 'client'
            : id === `${appAccessorsId}/server`
              ? 'server'
              : undefined
        if (side) {
          if (this.environment.config.consumer !== side) {
            const allowed = side === 'client' ? 'browser' : 'Nuxt SSR'
            this.error(
              `Cannot resolve ${id} in this environment. This entry is for ${allowed} builds only.`,
            )
          }
          return appEntries[side].dst
        }
      },
    })
    for (const mode of ['client', 'server'] as const) {
      addPluginTemplate({
        filename: `services/app-plugin.${mode}.mjs`,
        mode,
        order: -50,
        write: true,
        getContents: () => generateAppPlugin(appAdapter, mode, response),
      })
    }
    const ssrClosePlugin = resolve(nuxt.options.buildDir, 'services/ssr-close.mjs')
    addServerTemplate({
      filename: ssrClosePlugin,
      getContents: () =>
        [
          `import { closeSsrApps } from ${importSpecifier(response)}`,
          'export default app => { app.hooks.hook("afterResponse", closeSsrApps) }',
        ].join('\n'),
    })
    addNitroPlugin({ nitro2: ssrClosePlugin })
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
      getContents: () => generateAccessors(registries.nitro, source, adapter, 'Nitro'),
    })
    addTypeTemplate(
      {
        filename: 'types/services-app.d.ts',
        write: true,
        getContents: () =>
          [
            generateAppTypes(),
            generateAccessorTypes(
              appAccessorsId,
              appServices,
              source,
              types.definitions,
              appServices.filter((service) => service.environment === 'app'),
            ),
            generateAccessorTypes(
              `${appAccessorsId}/client`,
              registries.browser,
              source,
              types.definitions,
            ),
            generateAccessorTypes(
              `${appAccessorsId}/server`,
              registries.ssr,
              source,
              types.definitions,
            ),
          ].join('\n'),
      },
      { nuxt: true },
    )
    addTypeTemplate(
      {
        filename: 'types/services-nitro.d.ts',
        write: true,
        getContents: () =>
          generateAccessorTypes(nitroAccessorsId, registries.nitro, source, types.definitions),
        // Nuxt's App type checker follows typed route declarations into server source.
        // Only the explicit module's types are referenced there; runtime resolution stays in Nitro.
      },
      { nitro: true, nuxt: true },
    )

    if (nuxt.options.imports.autoImport !== false) {
      const reserved = reservedNames(appServices, appAccessors.dst)
      const names = accessorNames(appServices)
      for (const name of names) if (!reserved.has(name)) reserved.set(name, appAccessors.dst)
      nuxt.hook('imports:extend', (imports) =>
        checkImportCollisions(reserved, imports, 'Nuxt App', appAccessors.dst),
      )
      nuxt.hook('imports:context', async (context) => {
        nuxt.hook('app:templatesGenerated', async () => {
          const resolved = await context.getImports()
          const { staticImports, dynamicImports } = context.getInternalContext()
          checkImportCollisions(
            reserved,
            [...staticImports, ...dynamicImports, ...resolved],
            'Nuxt App',
            appAccessors.dst,
          )
        })
      })
      addImports(names.map((name) => ({ name, from: appAccessors.dst })))
    }

    const reserved = reservedNames(registries.nitro, nitroAccessorsId)
    const names = accessorNames(registries.nitro)
    for (const name of names) {
      if (!reserved.has(name)) reserved.set(name, nitroAccessorsId)
    }
    nuxt.hook('nitro:config', (config) => {
      // Configured plugins come before Nitro's scanned App and layer plugins.
      config.plugins = [plugin, ...(config.plugins ?? []).filter((path) => path !== plugin)]
      config.rollupConfig ??= {}
      config.rollupConfig.plugins = [
        config.rollupConfig.plugins,
        {
          name: '@up-nuxt/services:nitro-environment',
          resolveId(id: string) {
            if (
              id === appAccessorsId ||
              id === `${appAccessorsId}/client` ||
              id === `${appAccessorsId}/server`
            ) {
              throw new Error(`Cannot resolve ${id} in Nitro code. Use ${nitroAccessorsId}.`)
            }
          },
        },
      ].flat()
      // Kit's addServerImports initializes imports even when explicitly set to false.
      if (config.imports === false || config.imports?.autoImport === false) return
      config.imports ??= {}
      config.imports.imports ??= []
      checkImportCollisions(reserved, config.imports.imports, 'Nitro', nitroAccessorsId)
      const existing = new Set(
        config.imports.imports
          .filter(
            (entry) =>
              !entry.type &&
              !entry.disabled &&
              entry.from === nitroAccessorsId &&
              (!entry.as || entry.as === entry.name),
          )
          .map((entry) => entry.name),
      )
      config.imports.imports.push(
        ...names
          .filter((name) => !existing.has(name))
          .map((name) => ({ name, from: nitroAccessorsId })),
      )
    })
    nuxt.hook('nitro:init', async (nitro) => {
      // Nuxt's portable Nitro fallback leaves these Unimport fields untyped.
      const options = nitro.options as { imports?: false | { autoImport?: boolean } }
      const imports = nitro.unimport as
        | {
            getImports(): Promise<ImportEntry[]>
            getInternalContext(): { staticImports: ImportEntry[]; dynamicImports: ImportEntry[] }
          }
        | undefined
      if (options.imports && options.imports.autoImport !== false && imports) {
        const resolved = await imports.getImports()
        const { staticImports, dynamicImports } = imports.getInternalContext()
        // Check the original candidates too, before Unimport's priority rules hide a collision.
        checkImportCollisions(
          reserved,
          [...staticImports, ...dynamicImports, ...resolved],
          'Nitro',
          nitroAccessorsId,
        )
      }
    })
  },
})

export default module
