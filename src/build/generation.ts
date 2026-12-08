import { sep } from 'node:path'
import type { DiscoveredService } from './discovery.js'

export function importSpecifier(path: string): string {
  if (/[#?]/.test(path) || (sep !== '\\' && path.includes('\\'))) {
    throw new Error(`[up-nuxt/services] Cannot generate a portable import for "${path}". Avoid #, ? and literal backslashes in service paths.`)
  }
  return JSON.stringify(path.split(sep).join('/'))
}

export function generateRegistry(
  services: readonly DiscoveredService[],
  types?: { definitions: string, container: string },
): string {
  const imports = services.map((service, index) => `import service${index} from ${importSpecifier(service.file)}`)
  const registered = services.map((service, index) => `  ${JSON.stringify(service.id)}: service${index},`)
  const accessors = services.flatMap(service => [
    `    ${service.useName}: binding.use(${JSON.stringify(service.id)}),`,
    `    ${service.createName}: binding.create(${JSON.stringify(service.id)}),`,
  ])
  const metadata = services.flatMap(service => [
    `  { name: '${service.useName}', id: '${service.id}', operation: 'use' },`,
    `  { name: '${service.createName}', id: '${service.id}', operation: 'create' },`,
  ])
  const bindingName = services.length ? 'binding' : '_binding'

  return [
    ...(types ? [
      `import type { Definition, Resolution, ServiceArgs, SharedDefinition } from ${importSpecifier(types.definitions)}`,
      `import type { createServiceContainer } from ${importSpecifier(types.container)}`,
    ] : []),
    ...imports,
    '',
    'export const registry = Object.freeze({',
    ...registered,
    types ? '} satisfies Record<string, Definition>)' : '})',
    ...(types ? [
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
    ] : []),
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

export function generateNitroTypes(): string {
  return `declare module '#up-nuxt/services/nitro' {
  export const registry: typeof import('../services/nitro').registry
  export const bindAccessors: typeof import('../services/nitro').bindAccessors
  export const accessorImports: typeof import('../services/nitro').accessorImports
  export type Registry = import('../services/nitro').Registry
  export type ServiceId = import('../services/nitro').ServiceId
  export type Container = import('../services/nitro').Container
  export type AccessorBinding = import('../services/nitro').AccessorBinding
}
`
}
