import type { ModuleOptions as Features } from '@up-nuxt/features'
import type { ModuleOptions as Services } from '@up-nuxt/services'
import type { ModuleOptions as States } from '@up-nuxt/states'

export interface ModuleOptionsByKey {
  features: Features
  states: States
  services: Services
}

export type ModuleKey = keyof ModuleOptionsByKey

interface Registration {
  name: `@up-nuxt/${string}`
  configKey?: string
  dependencies?: readonly ModuleKey[]
}

export const registry: Record<ModuleKey, Registration> = {
  features: { name: '@up-nuxt/features', configKey: 'feature' },
  states: { name: '@up-nuxt/states' },
  services: { name: '@up-nuxt/services' },
}
