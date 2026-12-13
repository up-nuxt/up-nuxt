import { sep } from 'node:path'
import type { DiscoveredService } from './discovery.js'

export function importSpecifier(path: string): string {
  if (/[#?]/.test(path) || (sep !== '\\' && path.includes('\\'))) {
    throw new Error(
      `[up-nuxt/services] Cannot generate a portable import for "${path}". Avoid #, ? and literal backslashes in service paths.`,
    )
  }
  return JSON.stringify(path.split(sep).join('/'))
}

export function generateRegistry(
  services: readonly DiscoveredService[],
  types?: { definitions: string; container: string },
): string {
  const imports = services.map(
    (service, index) => `import service${index} from ${importSpecifier(service.file)}`,
  )
  const registered = services.map(
    (service, index) => `  ${JSON.stringify(service.id)}: service${index},`,
  )
  const accessors = services.flatMap((service) => [
    `    ${service.useName}: binding.use(${JSON.stringify(service.id)}),`,
    `    ${service.createName}: binding.create(${JSON.stringify(service.id)}),`,
  ])
  const metadata = services.flatMap((service) => [
    `  { name: '${service.useName}', id: '${service.id}', operation: 'use' },`,
    `  { name: '${service.createName}', id: '${service.id}', operation: 'create' },`,
  ])
  const bindingName = services.length ? 'binding' : '_binding'

  return [
    ...(types
      ? [
          `import type { Definition, Resolution, ServiceArgs, SharedDefinition } from ${importSpecifier(types.definitions)}`,
          `import type { createServiceContainer } from ${importSpecifier(types.container)}`,
        ]
      : []),
    ...imports,
    '',
    'export const registry = Object.freeze({',
    ...registered,
    types ? '} satisfies Record<string, Definition>)' : '})',
    ...(types
      ? [
          '',
          'export type Registry = typeof registry',
          'export type ServiceId = keyof Registry',
          'export type Container = ReturnType<typeof createServiceContainer<Registry>>',
          'type SharedAccessor<D> = [D] extends [SharedDefinition] ? () => Resolution<D> : never',
          '',
          'export interface AccessorBinding {',
          '  use<K extends ServiceId>(id: K): SharedAccessor<Registry[K]>',
          '  create<K extends ServiceId>(id: K): (...args: ServiceArgs<Registry[K]>) => Resolution<Registry[K]>',
          '}',
        ]
      : []),
    '',
    `export function bindAccessors(${bindingName}${types ? ': AccessorBinding' : ''}) {`,
    '  return {',
    ...accessors,
    '  }',
    '}',
    '',
    'export const accessorImports = [',
    ...metadata,
    types ? '] as const' : ']',
    '',
  ].join('\n')
}

export function generateAppTypes(): string {
  return `declare module '#up-nuxt/services/app-types' {
  export type BrowserRegistry = import('../services/browser').Registry
  export type SsrRegistry = import('../services/ssr').Registry
  export type BrowserAccessors = ReturnType<typeof import('../services/browser').bindAccessors>
  export type SsrAccessors = ReturnType<typeof import('../services/ssr').bindAccessors>
}
`
}

export const nitroRegistryId = '#up-nuxt/services/nitro-registry'
export const nitroAccessorsId = '#up-nuxt/services/nitro'
export const appAccessorsId = '#up-nuxt/services/app'

export function accessorNames(services: readonly DiscoveredService[]) {
  return [
    'defineService',
    'onServiceDispose',
    'useService',
    'createService',
    ...services.flatMap((service) => [service.useName, service.createName]),
  ]
}

export function generateAccessors(
  services: readonly DiscoveredService[],
  runtime: string,
  adapter: string,
  host: 'App' | 'Nitro',
): string {
  const [context, contextSource] =
    host === 'App' ? ['tryUseNuxtApp', '#app'] : ['useNitroApp', 'nitropack/runtime']
  return [
    `import { ${context} } from "${contextSource}"`,
    `import { use${host}Service, create${host}Service } from ${importSpecifier(adapter)}`,
    `export { defineService, onServiceDispose } from ${importSpecifier(runtime)}`,
    `function getApp() { return ${context}() }`,
    `export function useService(id) { return use${host}Service(getApp, id) }`,
    `export function createService(id, ...args) { return create${host}Service(getApp, id, args) }`,
    ...services.flatMap(({ id, useName, createName }) => [
      `export function ${useName}() { return useService(${JSON.stringify(id)}) }`,
      `export function ${createName}(...args) { return createService(${JSON.stringify(id)}, ...args) }`,
    ]),
    '',
  ].join('\n')
}

export function generateAppPlugin(
  adapter: string,
  mode: 'client' | 'server',
  response: string,
): string {
  return [
    'import { defineNuxtPlugin } from "#app"',
    `import { registry } from "#build/services/${mode === 'client' ? 'browser' : 'ssr'}"`,
    `import { installAppServices } from ${importSpecifier(adapter)}`,
    ...(mode === 'server' ? [`import { bindSsrClose } from ${importSpecifier(response)}`] : []),
    'export default defineNuxtPlugin({',
    '  name: "up-nuxt/services:app",',
    '  setup(app) {',
    mode === 'client'
      ? '    installAppServices(app, registry, close => app.vueApp.onUnmount(close))'
      : '    installAppServices(app, registry, close => bindSsrClose(app.ssrContext.event, close))',
    '  },',
    '})',
    '',
  ].join('\n')
}

export function generateNitroPlugin(adapter: string): string {
  return [
    `import { registry } from "${nitroRegistryId}"`,
    `import { installNitroServices } from ${importSpecifier(adapter)}`,
    'export default app => installNitroServices(app, registry)',
    '',
  ].join('\n')
}

export function generateAccessorTypes(
  id: string,
  services: readonly DiscoveredService[],
  runtime: string,
  definitions: string,
  genericServices = services,
): string {
  const definitionTypes = `import(${importSpecifier(definitions)})`
  return [
    `declare module '${id}' {`,
    `  export const defineService: typeof import(${importSpecifier(runtime)}).defineService`,
    `  export const onServiceDispose: typeof import(${importSpecifier(runtime)}).onServiceDispose`,
    `  type Args<D> = ${definitionTypes}.ServiceArgs<D>`,
    `  type Result<D> = ${definitionTypes}.Resolution<D>`,
    `  type Shared<D> = [D] extends [${definitionTypes}.SharedDefinition] ? true : false`,
    '  interface Registry {',
    ...services.map(
      ({ id, file }) =>
        `    ${JSON.stringify(id)}: typeof import(${importSpecifier(file)}).default`,
    ),
    '  }',
    `  type Key = ${genericServices === services ? 'keyof Registry' : genericServices.map(({ id }) => JSON.stringify(id)).join(' | ') || 'never'}`,
    '  type CreateRequest<K extends Key> = K extends Key ? [id: K, ...args: Args<Registry[K]>] : never',
    '  export function useService<K extends Key>(id: K, ...args: Shared<NoInfer<Registry[K]>> extends true ? [] : [unavailable: never]): Result<Registry[K]>',
    '  export function createService<K extends Key>(...request: [id: K, ...args: Args<Registry[K]>] & NoInfer<CreateRequest<K>>): Result<Registry[K]>',
    ...services.flatMap(({ id, useName, createName }) => [
      `  export const ${useName}: Shared<Registry[${JSON.stringify(id)}]> extends true ? () => Result<Registry[${JSON.stringify(id)}]> : never`,
      `  export const ${createName}: (...args: Args<Registry[${JSON.stringify(id)}]>) => Result<Registry[${JSON.stringify(id)}]>`,
    ]),
    '}',
    '',
  ].join('\n')
}
