import { defineNuxtModule, hasNuxtModule, useLogger } from '@up-nuxt/kit'
import type { NuxtModule } from '@up-nuxt/kit'
import { resolveModules } from './core/resolve.js'
import { conflicts, isOptions } from './core/validate.js'
import { registry } from './modules/index.js'
import type { ModuleOptions } from './types.js'

export type { ModuleOptions } from './types.js'

const upNuxt: NuxtModule<ModuleOptions> = defineNuxtModule<ModuleOptions>({
  meta: {
    name: 'up-nuxt',
    configKey: 'up',
    compatibility: { nuxt: '^4.7.1' },
  },
  async moduleDependencies(nuxt) {
    // Nuxt resolves dependencies before setup, including for a disabled parent.
    const up: unknown = Reflect.get(nuxt.options, 'up')
    if (up === false) return {}
    if (up !== undefined && !isOptions(up)) {
      throw new TypeError('[up-nuxt] Expected an options object for up.')
    }
    const entry = nuxt.options.modules.find(
      (m) => Array.isArray(m) && (m[0] === 'up-nuxt' || m[0] === upNuxt),
    )
    const options = await upNuxt.getOptions!(Array.isArray(entry) ? entry[1] : {}, nuxt)
    const logger = useLogger('up-nuxt')
    const dependencies: Record<string, { overrides: Record<string, unknown> }> = {}
    for (const [key, overrides] of resolveModules(options)) {
      const { name, configKey = name } = registry[key]
      if (nuxt.options.dev && hasNuxtModule(name, nuxt)) {
        logger.warn(
          `${name} is already listed in modules. Remove its standalone entry to let up-nuxt manage it.`,
        )
      }
      for (const field of conflicts(Reflect.get(nuxt.options, configKey), overrides)) {
        logger.warn(`up.${key}.${field} overrides ${configKey}.${field}.`)
      }
      dependencies[name] = { overrides }
    }
    return dependencies
  },
})

export default upNuxt
