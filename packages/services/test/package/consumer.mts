import module, { type ModuleOptions } from '@up-nuxt/services'
import type * as runtime from '@up-nuxt/services/runtime'
import {
  createService,
  defineService,
  onServiceDispose,
  useService,
} from '@up-nuxt/services/runtime'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Assert<T extends true> = T

const options: ModuleOptions = {}
const invalidOptions: ModuleOptions = {
  // @ts-expect-error The module currently has no configurable options.
  unsupported: true,
}
void [module, options, invalidOptions]

const parameterized = defineService((name: string) => ({ name }) as const)
export type RuntimeExports = Assert<
  Equal<keyof typeof runtime, 'defineService' | 'useService' | 'createService' | 'onServiceDispose'>
>

const literal = defineService(() => 'ready' as const)
const composite = defineService(() => {
  onServiceDispose(async () => {})
  const worker = createService(parameterized, 'job')
  const status = useService(literal)
  // @ts-expect-error Required positional arguments prevent shared resolution.
  useService(parameterized)
  return { worker, status }
})
const _resolve = () => useService(composite)
export type Contract = Assert<
  Equal<
    ReturnType<typeof _resolve>,
    {
      worker: { readonly name: string }
      status: 'ready'
    }
  >
>
// @ts-expect-error Neither a native async factory nor a thenable is a synchronous service.
defineService(async () => 1)
// @ts-expect-error Package exports hide internal entry points.
void import('@up-nuxt/services/runtime/core/container.js')
