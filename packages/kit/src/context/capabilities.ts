import type {
  CapabilityKey,
  CapabilityReader,
  CapabilityRegistry,
  FeatureScopeSource,
  UpNuxtCapabilities,
} from '../contracts/index.js'
import type { DiagnosticInput } from '../diagnostics/index.js'

type Fail = (input: DiagnosticInput) => never

function snapshotSources(value: unknown, fail: Fail) {
  if (!Array.isArray(value)) {
    fail({ code: 'INVALID_FEATURE_SOURCES', message: 'Expected an array of feature scopes.' })
  }
  return Object.freeze(
    value.map((item: FeatureScopeSource, index) => {
      if (
        !item ||
        typeof item.featureId !== 'string' ||
        !item.featureId ||
        typeof item.directory !== 'string' ||
        !item.directory ||
        (item.scope !== 'app' && item.scope !== 'server') ||
        (item.layer !== undefined && typeof item.layer !== 'string')
      ) {
        fail({
          code: 'INVALID_FEATURE_SOURCES',
          message: `Invalid feature scope at index ${index}.`,
        })
      }
      const { featureId, scope, directory, layer } = item
      return Object.freeze({ featureId, scope, directory, ...(layer !== undefined && { layer }) })
    }),
  )
}

export function createCapabilities() {
  const entries = new Map<CapabilityKey, { owner: string; value: unknown }>()
  let sealed = false

  function reader(fail: Fail): CapabilityReader {
    function get<K extends CapabilityKey>(key: K) {
      if (!sealed) {
        fail({ code: 'CAPABILITIES_NOT_READY', message: `Read "${key}" inside onReady().` })
      }
      return entries.get(key)?.value as UpNuxtCapabilities[K] | undefined
    }

    return Object.freeze<CapabilityReader>({
      get,
      require(key) {
        const value = get(key)
        if (value === undefined) {
          fail({ code: 'MISSING_CAPABILITY', message: `No provider registered for "${key}".` })
        }
        return value
      },
    })
  }

  function forModule(owner: string, fail: Fail): CapabilityRegistry {
    return {
      ...reader(fail),
      provide(key, value) {
        if (sealed) {
          fail({ code: 'REGISTRATION_CLOSED', message: `Cannot provide "${key}" after setup.` })
        }
        const previous = entries.get(key)
        if (previous) {
          fail({
            code: 'DUPLICATE_CAPABILITY',
            message: `"${key}" is already provided by ${previous.owner}.`,
          })
        }
        if (value === undefined) {
          fail({ code: 'INVALID_CAPABILITY', message: `"${key}" cannot be undefined.` })
        }
        entries.set(key, {
          owner,
          value: key === 'features:sources' ? snapshotSources(value, fail) : value,
        })
      },
    }
  }

  return {
    reader,
    forModule,
    seal() {
      sealed = true
    },
    remove(owner: string) {
      for (const [key, entry] of entries) if (entry.owner === owner) entries.delete(key)
    },
    clear() {
      sealed = true
      entries.clear()
    },
  }
}
