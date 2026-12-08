import { expectTypeOf } from 'vitest'
import { createServiceContainer } from '../../src/runtime/core/container.js'
import { createService, defineLazyService, defineService, onServiceDispose, useService } from '../../src/runtime/index.js'

const settings = defineService(() => ({ theme: 'dark' as const }))
const player = defineService((source: string, volume = 1, ...tags: string[]) => ({ source, volume, tags }))
const optional = defineService((value?: number) => value)
const rest = defineService((...ids: number[]) => ids)
const lazyPlayer = defineLazyService(async () => ({ default: player }))
const lazySettings = defineLazyService(async () => ({ default: settings }))
const imported = defineLazyService(() => import('../unit/fingerprint.js'))
const container = createServiceContainer({ settings, player, optional, rest, lazyPlayer, lazySettings, imported })

const createPlayer = (source: string, volume?: number, ...tags: string[]) =>
  container.create('player', source, volume, ...tags)
expectTypeOf(createPlayer).returns.toEqualTypeOf<{ source: string, volume: number, tags: string[] }>()
expectTypeOf(container.use('settings')).toEqualTypeOf<{ theme: 'dark' }>()
expectTypeOf(container.use('optional')).toEqualTypeOf<number | undefined>()
expectTypeOf(container.create('optional', 1)).toEqualTypeOf<number | undefined>()
expectTypeOf(container.use('rest')).toEqualTypeOf<number[]>()
expectTypeOf(container.create('rest', 1, 2)).toEqualTypeOf<number[]>()
expectTypeOf(container.use('lazySettings')).toEqualTypeOf<Promise<{ theme: 'dark' }>>()
expectTypeOf(container.use('imported')).toEqualTypeOf<Promise<{ generate: (path: string) => Promise<number> }>>()
expectTypeOf(container.create('lazyPlayer', '/audio', undefined, 'loop'))
  .toEqualTypeOf<Promise<{ source: string, volume: number, tags: string[] }>>()

defineService(() => {
  expectTypeOf(useService(settings)).toEqualTypeOf<{ theme: 'dark' }>()
  expectTypeOf(useService(lazySettings)).toEqualTypeOf<Promise<{ theme: 'dark' }>>()
  expectTypeOf(createService(player, '/audio')).toEqualTypeOf<ReturnType<typeof createPlayer>>()
  expectTypeOf(createService(lazyPlayer, '/audio')).toEqualTypeOf<Promise<ReturnType<typeof createPlayer>>>()
  onServiceDispose(async () => {})
  // @ts-expect-error Required factory parameters prohibit shared access.
  useService(player)
  // @ts-expect-error The same restriction applies to lazy definitions.
  useService(lazyPlayer)
  // @ts-expect-error The argument tuple is inferred from the definition.
  createService(player, 10)
})

// @ts-expect-error Required factory parameters prohibit shared access.
container.use('player')
// @ts-expect-error The same restriction applies to lazy definitions.
container.use('lazyPlayer')
// @ts-expect-error Unknown registry key.
container.use('unknown')
// @ts-expect-error Missing required argument.
container.create('player')
// @ts-expect-error Incorrect optional argument.
container.create('player', '/audio', 'loud')
// @ts-expect-error Incorrect rest argument.
container.create('player', '/audio', 1, false)
// @ts-expect-error Lazy independent creation also requires its arguments.
container.create('lazyPlayer')
// @ts-expect-error Async factories are unsupported.
defineService(async () => 1)
// @ts-expect-error A possibly asynchronous factory is unsupported.
defineService(() => Math.random() > 0.5 ? 1 : Promise.resolve(1))
// @ts-expect-error A loader must resolve to a module with a regular service as its default export.
defineLazyService(async () => ({ default: lazySettings }))
// @ts-expect-error A bare factory is not a service definition.
defineLazyService(async () => ({ default: () => 1 }))

const selectedKey = Math.random() > 0.5 ? 'player' : 'optional'
const selectedDefinition = Math.random() > 0.5 ? player : optional
// @ts-expect-error The tuple must match the key selected at runtime.
container.create(selectedKey, '/audio')
// @ts-expect-error A possibly numeric factory cannot receive a string argument.
createService(selectedDefinition, '/audio')

declare function structuralThenable(): { then: (resolve: (value: number) => void) => void }
declare function partialThenable(): { then?: (resolve: (value: number) => void) => void }
declare function withPromiseLike(): number | PromiseLike<number>

// @ts-expect-error Runtime assimilation also treats a callable structural then member as async.
defineService(structuralThenable)
// @ts-expect-error A possibly callable then member cannot be guaranteed to be synchronous.
defineService(partialThenable)
// @ts-expect-error A promise-like union member is rejected even when it is not a native Promise.
defineService(withPromiseLike)

const immutable = defineService(() => ({ label: 'ready', fn: (x: number) => x + 1 }) as const)
const primitive = defineService((): 'ready' | 42 => Math.random() > 0.5 ? 'ready' : 42)
const callable = defineService(() => (value: string) => value.length)
function identity<T>(value: T): T { return value }
// @ts-expect-error An unconstrained generic could return a Promise passed as its argument.
defineService(identity)
const concrete = defineService((value: number) => identity(value))
function overloaded(value: number): number
function overloaded(value: string): string
function overloaded(value: number | string): number | string {
  return value
}
const overload = defineService(overloaded)
const readonlyContainer = createServiceContainer({ immutable, primitive, callable, concrete, overload })
expectTypeOf(readonlyContainer.use('immutable')).toEqualTypeOf<{ readonly label: 'ready', readonly fn: (x: number) => number }>()
expectTypeOf(readonlyContainer.use('primitive')).toEqualTypeOf<'ready' | 42>()
expectTypeOf(readonlyContainer.use('callable')).toEqualTypeOf<(value: string) => number>()
expectTypeOf(readonlyContainer.create('concrete', 42)).toEqualTypeOf<number>()
expectTypeOf(readonlyContainer.create('overload', 'value')).toEqualTypeOf<string>()
// @ts-expect-error Parameters and ReturnType use the last visible overload.
readonlyContainer.create('overload', 42)
// @ts-expect-error Untyped factory results cannot be guaranteed to be synchronous.
defineService(() => JSON.parse('42'))
