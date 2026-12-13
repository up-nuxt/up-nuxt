import { defineUpNuxtModule, useUpNuxt, type NuxtModule } from '@up-nuxt/kit'
export { NUXT_DEVTOOLS_GROUP_ID, onDevtoolsReady } from '@up-nuxt/kit/devtools'
import type { FeatureScopeSource } from '@up-nuxt/kit/contracts'

declare module '@up-nuxt/kit/contracts' {
  interface UpNuxtCapabilities {
    'test:value': number
  }
}

interface Options {
  enabled?: boolean
}

const example: NuxtModule<Options> = defineUpNuxtModule<Options>({
  name: 'example',
  defaults: { enabled: true },
  setup(options, nuxt, up) {
    if (!options.enabled) return false
    up.capabilities.provide('test:value', 42)
    // @ts-expect-error Capability payloads follow the declared contract.
    up.capabilities.provide('test:value', '42')
    // @ts-expect-error The public context cannot register providers.
    useUpNuxt(nuxt).capabilities.provide('test:value', 1)
    up.onReady((capabilities) => {
      const answer: number = capabilities.require('test:value')
      const sources: readonly FeatureScopeSource[] | undefined =
        capabilities.get('features:sources')
      // @ts-expect-error Undeclared capabilities are not implicitly any.
      capabilities.get('test:missing')
      // @ts-expect-error Feature scope records are immutable.
      if (sources?.[0]) sources[0].scope = 'server'
      up.logger.debug(answer)
    })
  },
})
export default example
