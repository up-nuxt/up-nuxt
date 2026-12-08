import type { AccessorBinding, Container } from '#up-nuxt/services/nitro'
import { bindAccessors } from '#up-nuxt/services/nitro'

export function checkNitroTypes(binding: AccessorBinding, container: Container) {
  const accessors = bindAccessors(binding)
  const database: 'NITRO_ONLY_SENTINEL' = accessors.useDatabaseService()
  const layerCounter: number = container.use('counter')
  const definition = defineService(() => database)
  const lazyDefinition = defineLazyService(async () => ({ default: definition }))
  // @ts-expect-error App services are absent from the Nitro registry.
  accessors.useRequestInfoService()
  // @ts-expect-error The Nitro registry rejects unknown identifiers.
  container.create('fingerprint')
  // @ts-expect-error Runtime accessors are not auto-imported yet.
  useCounterService()
  return { database, layerCounter, definition, lazyDefinition }
}
