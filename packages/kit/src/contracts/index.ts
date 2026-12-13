/** A validated feature scope. Only Features decides how a directory maps to an ID. */
export interface FeatureScopeSource {
  readonly featureId: string
  readonly scope: 'app' | 'server'
  readonly directory: string
  readonly layer?: string
}

/** Extend this interface through module augmentation of @up-nuxt/kit/contracts. */
export interface UpNuxtCapabilities {
  'features:sources': readonly FeatureScopeSource[]
}

export type CapabilityKey = keyof UpNuxtCapabilities & string

export interface CapabilityReader {
  get<K extends CapabilityKey>(key: K): UpNuxtCapabilities[K] | undefined
  require<K extends CapabilityKey>(key: K): UpNuxtCapabilities[K]
}

export interface CapabilityRegistry extends CapabilityReader {
  provide<K extends CapabilityKey>(key: K, value: UpNuxtCapabilities[K]): void
}

export interface UpDiagnostic {
  readonly code: string
  readonly module: string
  readonly severity: 'error' | 'warning'
  readonly message: string
  readonly paths?: readonly string[]
  readonly featureId?: string
}
