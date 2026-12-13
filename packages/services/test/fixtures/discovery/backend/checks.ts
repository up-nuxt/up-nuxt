import { createService, useDatabaseService, useService } from '#up-nuxt/services/nitro'

export function checkNitroTypes(key: 'database' | 'worker') {
  const database: 'NITRO_ONLY_SENTINEL' = useDatabaseService().label
  const generic: 'NITRO_ONLY_SENTINEL' = useService('database').label
  const layerCounter: number = useCounterService()
  const worker: string = createWorkerService('fixture').name
  const genericWorker: string = createService('worker', 'fixture').name
  const instance: 'NITRO_ONLY_SENTINEL' = createService('database').label
  const definition = defineService(() => database)
  // @ts-expect-error App services are absent from the Nitro registry.
  useRequestInfoService()
  // @ts-expect-error The Nitro registry rejects unknown identifiers.
  createService('fingerprint')
  // @ts-expect-error A shared worker requires a zero-argument factory.
  useWorkerService()
  // @ts-expect-error Generic shared resolution also requires a zero-argument factory.
  useService('worker')
  // @ts-expect-error Worker creation requires a string.
  createWorkerService(123)
  // @ts-expect-error The generic worker factory requires a name.
  createService('worker')
  // @ts-expect-error The chosen service key must match its argument tuple.
  createService(key, 'fixture')
  // @ts-expect-error Every possible key must name a zero-argument factory for shared resolution.
  useService(key)
  return { database, generic, layerCounter, worker, genericWorker, instance, definition }
}
