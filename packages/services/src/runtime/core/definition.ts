const serviceFactory = Symbol('service factory')

export interface ServiceDefinition<Args extends unknown[], Result> {
  readonly [serviceFactory]: (...args: Args) => Result
}

export type Definition = ServiceDefinition<never[], unknown>
export type SharedDefinition = ServiceDefinition<[], unknown>

export type ServiceArgs<D> = D extends ServiceDefinition<infer Args, unknown> ? Args : never

export type Resolution<D> = D extends ServiceDefinition<never[], infer Result> ? Result : never

type Factory = (...args: never[]) => unknown

type CallableThen<Result> = Result extends { then?: infer Then } ? Extract<Then, Factory> : never
// An inferred any would bypass the structural thenable check.
type SyncResult<Result> = 0 extends 1 & Result
  ? never
  : CallableThen<Result> extends never
    ? unknown
    : never

export function defineService<F extends Factory>(
  factory: F & SyncResult<ReturnType<F>>,
): ServiceDefinition<Parameters<F>, ReturnType<F>>
export function defineService(factory: Factory): Definition {
  if (typeof factory !== 'function') {
    throw new TypeError('defineService() requires a factory function.')
  }
  return Object.freeze({ [serviceFactory]: factory })
}

export function runFactory(definition: Definition, args: unknown[]): unknown {
  // Callers pair each definition with its inferred tuple before entering the erased core.
  const factory = definition[serviceFactory] as (...args: unknown[]) => unknown
  return factory(...args)
}
