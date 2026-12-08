const serviceFactory = Symbol('service factory')
const serviceLoader = Symbol('service loader')

export interface ServiceDefinition<Args extends unknown[], Result> {
  readonly [serviceFactory]: (...args: Args) => Result
}

type RegularDefinition = ServiceDefinition<never[], unknown>

export interface LazyServiceDefinition<Definition extends RegularDefinition> {
  readonly [serviceLoader]: () => Promise<Definition>
}

export type Definition = RegularDefinition | LazyServiceDefinition<RegularDefinition>
export type SharedDefinition =
  | ServiceDefinition<[], unknown>
  | LazyServiceDefinition<ServiceDefinition<[], unknown>>

type FactoryDefinition<D> = D extends LazyServiceDefinition<infer Loaded> ? Loaded : D
export type ServiceArgs<D> =
  FactoryDefinition<D> extends ServiceDefinition<infer Args, unknown> ? Args : never

type ServiceValue<D> =
  FactoryDefinition<D> extends ServiceDefinition<never[], infer Result> ? Result : never

export type Resolution<D> =
  D extends LazyServiceDefinition<RegularDefinition> ? Promise<ServiceValue<D>> : ServiceValue<D>

type Factory = (...args: never[]) => unknown

type CallableThen<Result> = Result extends { then?: infer Then } ? Extract<Then, Factory> : never
// An inferred any would bypass the structural thenable check.
type SyncResult<Result> = 0 extends (1 & Result) ? never
  : CallableThen<Result> extends never ? unknown : never

export function defineService<F extends Factory>(
  factory: F & SyncResult<ReturnType<F>>,
): ServiceDefinition<Parameters<F>, ReturnType<F>>
export function defineService(factory: Factory): RegularDefinition {
  if (typeof factory !== 'function') {
    throw new TypeError('defineService() requires a factory function.')
  }
  return Object.freeze({ [serviceFactory]: factory })
}

export function defineLazyService<D extends RegularDefinition>(
  loader: () => Promise<{ default: D }>,
): LazyServiceDefinition<D> {
  if (typeof loader !== 'function') {
    throw new TypeError('defineLazyService() requires a loader function.')
  }

  let pending: Promise<D> | undefined
  return Object.freeze({
    [serviceLoader]() {
      pending ??= Promise.resolve().then(loader).then((module) => {
        const definition = module?.default
        if (!isRegularDefinition(definition)) {
          throw new TypeError('Expected a module with a default export created by defineService().')
        }
        return definition
      }).catch((error: unknown) => {
        pending = undefined
        throw error
      })
      return pending
    },
  })
}

function isRegularDefinition(value: unknown): value is RegularDefinition {
  return typeof value === 'object' && value !== null
    && serviceFactory in value && typeof value[serviceFactory] === 'function'
}

export function isLazyDefinition(
  definition: Definition,
): definition is LazyServiceDefinition<RegularDefinition> {
  return serviceLoader in definition
}

export function loadDefinition(definition: LazyServiceDefinition<RegularDefinition>) {
  return definition[serviceLoader]()
}

export function runFactory(definition: RegularDefinition, args: unknown[]): unknown {
  // Callers pair each definition with its inferred tuple before entering the erased core.
  const factory = definition[serviceFactory] as (...args: unknown[]) => unknown
  return factory(...args)
}
