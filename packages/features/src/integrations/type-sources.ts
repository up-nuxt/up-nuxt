import { sep } from 'node:path'
import type { Nuxt } from '@up-nuxt/kit'
import type { FeatureRegistry } from '../core/types.js'

export function registerFeatureTypeSources(registry: FeatureRegistry, nuxt: Nuxt) {
  const paths = { app: new Set<string>(), server: new Set<string>() }
  for (const feature of registry.features) {
    for (const source of feature.sources) {
      for (const scope of source.scopes) {
        if (scope.kind === 'app' || scope.kind === 'server')
          paths[scope.kind].add(`${scope.path.split(sep).join('/')}/**/*`)
      }
    }
  }

  if (paths.app.size) {
    nuxt.hook('prepare:types', ({ tsConfig }) => {
      tsConfig.include = [...new Set([...(tsConfig.include ?? []), ...paths.app])]
    })
  }
  if (paths.server.size) {
    // Nitro 2 writes Nuxt's server project, so give it the server scopes directly.
    nuxt.hook('nitro:config', (config) => {
      const tsConfig = ((config.typescript ??= {}).tsConfig ??= {})
      tsConfig.include = [...new Set([...(tsConfig.include ?? []), ...paths.server])]
    })
  }
}
