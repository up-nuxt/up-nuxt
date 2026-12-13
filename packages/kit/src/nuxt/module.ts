import { defineNuxtModule } from '@nuxt/kit'
import type {
  ModuleDefinition,
  ModuleOptions,
  ModuleSetupReturn,
  Nuxt,
  NuxtModule,
} from '@nuxt/schema'
import { getCoordinator, type UpModuleContext } from '../context/context.js'
import { UpNuxtError } from '../diagnostics/index.js'

type Definition<T extends ModuleOptions> = ModuleDefinition<T, Partial<T>, false>

export interface UpModuleDefinition<T extends ModuleOptions> extends Omit<Definition<T>, 'setup'> {
  /** Lowercase, unscoped package name, e.g. 'states'. */
  name: string
  configKey?: string
  setup(options: T, nuxt: Nuxt, up: UpModuleContext): ModuleSetupReturn
}

export function defineUpNuxtModule<T extends ModuleOptions = Record<string, never>>(
  definition: UpModuleDefinition<T>,
): NuxtModule<T> {
  const { name, configKey, meta, setup, moduleDependencies, ...rest } = definition
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)) {
    throw new UpNuxtError('@up-nuxt/kit', {
      code: 'INVALID_MODULE_NAME',
      message: `Invalid module name "${name}".`,
    })
  }
  const id = `@up-nuxt/${name}`
  return defineNuxtModule<T>({
    ...rest,
    meta: {
      ...meta,
      name: id,
      configKey: configKey ?? meta?.configKey ?? id,
      compatibility: { nuxt: '^4.7.1', ...meta?.compatibility },
    },
    moduleDependencies(nuxt) {
      // Nuxt 4.7 resolves dependencies before setup, even for transitive modules.
      // Reserve our modules:done handler before Nuxt registers its imports scanner.
      getCoordinator(nuxt)
      return typeof moduleDependencies === 'function'
        ? moduleDependencies(nuxt)
        : (moduleDependencies ?? {})
    },
    async setup(options, nuxt) {
      const coordinator = getCoordinator(nuxt)
      const up = coordinator.register(id)
      try {
        const result = await setup(options, nuxt, up)
        if (result === false) coordinator.unregister(id)
        return result
      } catch (error) {
        coordinator.abort()
        throw error
      }
    },
  })
}
