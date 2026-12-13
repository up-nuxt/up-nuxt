import {
  createService as createNitro,
  useDatabaseService,
  useService as useNitro,
} from '#up-nuxt/services/nitro'

export function checkNitroTypes(key: 'database' | 'worker') {
  const nitroNamed: 'nitro' = useAuditValueService().runtime
  const nitroGeneric: 'nitro' = useService('audit-value').runtime
  const nitroNamedInput: number = createAuditValueService(42).input
  const nitroGenericInput: number = createService('audit-value', 42).input
  const nitroExplicitInput: number = createNitro('audit-value', 42).input
  // @ts-expect-error The Nitro factory accepts a number even with a same-named App service.
  createNitro('audit-value', 'app')
  void [nitroNamed, nitroGeneric, nitroNamedInput, nitroGenericInput, nitroExplicitInput]
  const database: 'NITRO_ONLY_SENTINEL' = useDatabaseService().label
  const generic: 'NITRO_ONLY_SENTINEL' = useNitro('database').label
  const layerCounter: number = useCounterService()
  const worker: string = createWorkerService('fixture').name
  const genericWorker: string = createNitro('worker', 'fixture').name
  const instance: 'NITRO_ONLY_SENTINEL' = createNitro('database').label
  const definition = defineService(() => database)
  // @ts-expect-error App services are absent from the Nitro registry.
  useRequestInfoService()
  // @ts-expect-error The Nitro registry rejects unknown identifiers.
  createNitro('fingerprint')
  // @ts-expect-error A shared worker requires a zero-argument factory.
  useWorkerService()
  // @ts-expect-error Generic shared resolution also requires a zero-argument factory.
  useNitro('worker')
  // @ts-expect-error Worker creation requires a string.
  createWorkerService(123)
  // @ts-expect-error The generic worker factory requires a name.
  createNitro('worker')
  // @ts-expect-error The chosen service key must match its argument tuple.
  createNitro(key, 'fixture')
  // @ts-expect-error Every possible key must name a zero-argument factory for shared resolution.
  useNitro(key)
  return { database, generic, layerCounter, worker, genericWorker, instance, definition }
}
