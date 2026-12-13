import { lstat, readdir, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'

export type ServiceEnvironment = 'app' | 'browser' | 'ssr' | 'nitro'
export type RegistryEnvironment = Exclude<ServiceEnvironment, 'app'>

export interface ServiceRoot {
  readonly directory: string
  readonly scope: 'app' | 'nitro'
}

export interface DiscoveredService {
  readonly id: string
  readonly file: string
  readonly environment: ServiceEnvironment
  readonly useName: string
  readonly createName: string
}

const kebabCase = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const testFile = /\.(?:test|spec)(?=\.|$)/
const declaration = /\.d\.ts$/

function fail(message: string): never {
  throw new Error(`[up-nuxt/services] ${message}`)
}

export function comparePath(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function identifyService(
  scope: ServiceRoot['scope'],
  file: string,
  path: readonly string[],
): DiscoveredService {
  const filename = path.at(-1)
  if (!filename?.endsWith('.ts')) fail(`Expected a TypeScript service file: "${file}".`)
  let stem = filename.slice(0, -3)
  let environment: ServiceEnvironment = scope
  const suffix = /\.(client|server)$/.exec(stem)
  if (suffix) {
    if (scope === 'nitro')
      fail(`Environment suffixes are only supported in App services: "${file}".`)
    environment = suffix[1] === 'client' ? 'browser' : 'ssr'
    stem = stem.slice(0, -suffix[0].length)
  }

  const parts = [...path.slice(0, -1), stem]
  if (parts.some((part) => !kebabCase.test(part))) {
    fail(
      `Invalid service path "${file}". Use lowercase kebab-case segments starting with a letter.`,
    )
  }
  const id = parts.join('.')
  const accessor = parts
    .flatMap((part) => part.split('-'))
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('')
  return Object.freeze({
    id,
    file,
    environment,
    useName: `use${accessor}Service`,
    createName: `create${accessor}Service`,
  })
}

export async function discoverServices(
  roots: readonly ServiceRoot[],
  isIgnored: (path: string) => boolean = () => false,
): Promise<readonly DiscoveredService[]> {
  const physicalRoots = new Map<string, ServiceRoot['scope']>()
  const physicalFiles = new Map<string, string>()
  const services: DiscoveredService[] = []

  async function visit(
    directory: string,
    logicalDirectory: string,
    scope: ServiceRoot['scope'],
    path: readonly string[] = [],
  ) {
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries.sort((a, b) => comparePath(a.name, b.name))) {
      if (
        entry.name.startsWith('.') ||
        ['node_modules', '__tests__', '__fixtures__'].includes(entry.name)
      )
        continue
      const file = join(directory, entry.name)
      const logicalFile = join(logicalDirectory, entry.name)
      if (isIgnored(logicalFile)) continue
      if (entry.isSymbolicLink())
        fail(`Symbolic links are not supported inside service roots: "${file}".`)
      const segments = [...path, entry.name]
      if (entry.isDirectory()) {
        await visit(file, logicalFile, scope, segments)
        continue
      }
      if (
        !entry.isFile() ||
        !entry.name.endsWith('.ts') ||
        declaration.test(entry.name) ||
        testFile.test(entry.name)
      )
        continue

      const stat = await lstat(file, { bigint: true })
      if (!stat.isFile()) fail(`Service file changed during discovery: "${file}".`)
      const key = stat.ino ? `${stat.dev}:${stat.ino}` : await realpath(file)
      const existing = physicalFiles.get(key)
      if (existing) fail(`Duplicate physical service files: "${existing}" and "${file}".`)
      physicalFiles.set(key, file)
      services.push(identifyService(scope, file, segments))
    }
  }

  for (const { directory, scope } of [...roots].sort((a, b) =>
    comparePath(a.directory, b.directory),
  )) {
    const path = resolve(directory)
    const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
    if (!stat) continue
    if (!stat.isDirectory()) fail(`Service root must be a real directory: "${path}".`)
    const physical = await realpath(path)
    const key = stat.ino ? `${stat.dev}:${stat.ino}` : physical
    const previous = physicalRoots.get(key)
    if (previous === scope) continue
    if (previous) fail(`Service root "${physical}" is configured for both Nuxt App and Nitro.`)
    physicalRoots.set(key, scope)
    await visit(physical, path, scope)
  }

  return Object.freeze(
    services.sort((a, b) => comparePath(a.id, b.id) || comparePath(a.file, b.file)),
  )
}

export function serviceRegistries(services: readonly DiscoveredService[]) {
  const sorted = [...services].sort(
    (a, b) => comparePath(a.id, b.id) || comparePath(a.file, b.file),
  )
  const app = sorted.filter((service) => service.environment !== 'nitro')
  const nitro = sorted.filter((service) => service.environment === 'nitro')

  for (const [scope, entries] of [
    ['Nuxt App', app],
    ['Nitro', nitro],
  ] as const) {
    const ids = new Map<string, DiscoveredService>()
    const names = new Map<string, DiscoveredService>()
    for (const service of entries) {
      const duplicate = ids.get(service.id)
      if (duplicate) {
        fail(
          `Duplicate ${scope} service ID "${service.id}": "${duplicate.file}" and "${service.file}".`,
        )
      }
      ids.set(service.id, service)

      for (const name of [service.useName, service.createName]) {
        const collision = names.get(name)
        if (collision)
          fail(
            `${scope} accessor "${name}" collides between "${collision.file}" and "${service.file}".`,
          )
        names.set(name, service)
      }
    }
  }

  return Object.freeze({
    browser: Object.freeze(app.filter((service) => service.environment !== 'ssr')),
    ssr: Object.freeze(app.filter((service) => service.environment !== 'browser')),
    nitro: Object.freeze(nitro),
  })
}

export interface ImportEntry {
  readonly name: string
  readonly as?: string
  readonly from: string
  readonly type?: boolean
  readonly disabled?: boolean
}

export function checkImportCollisions(
  reserved: ReadonlyMap<string, string>,
  imports: readonly ImportEntry[],
  scope: string,
  source?: string,
) {
  for (const entry of imports) {
    if (entry.type || entry.disabled) continue
    const name = entry.as || entry.name
    const owner = reserved.get(name)
    const ownDefinition = name === 'defineService' && name === entry.name && owner === entry.from
    const ownAccessor = source === entry.from && entry.name === name
    if (owner && !ownDefinition && !ownAccessor) {
      fail(`${scope} auto-import "${name}" from "${entry.from}" collides with "${owner}".`)
    }
  }
}
