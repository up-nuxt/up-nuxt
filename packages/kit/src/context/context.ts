import { useLogger, useNuxt, type NuxtLogger } from '@nuxt/kit'
import type { Nuxt } from '@nuxt/schema'
import type { CapabilityReader, CapabilityRegistry, UpDiagnostic } from '../contracts/index.js'
import {
  diagnostic,
  formatDiagnostic,
  UpNuxtError,
  type DiagnosticInput,
} from '../diagnostics/index.js'
import { createCapabilities } from './capabilities.js'

// The key stays stable across protocol changes so incompatible copies fail visibly.
const slot = Symbol.for('@up-nuxt/kit/context')
export const KIT_PROTOCOL = 1

type Phase = 'collecting' | 'resolving' | 'ready' | 'failed' | 'closed'
type Consumer = (capabilities: CapabilityReader) => void | Promise<void>

export interface UpNuxtContext {
  readonly phase: Phase
  readonly modules: readonly string[]
  readonly diagnostics: readonly UpDiagnostic[]
  readonly capabilities: CapabilityReader
}

export interface UpModuleContext extends UpNuxtContext {
  readonly logger: NuxtLogger
  readonly capabilities: CapabilityRegistry
  onReady(callback: Consumer): void
  warn(input: DiagnosticInput): void
  fail(input: DiagnosticInput): never
}

function createContext(nuxt: Nuxt) {
  let phase: Phase = 'collecting'
  const modules = new Map<string, Consumer[]>()
  const diagnostics: UpDiagnostic[] = []
  const registry = createCapabilities()

  function failureFor(name: string) {
    return (input: DiagnosticInput): never => {
      const error = new UpNuxtError(name, input)
      if (phase !== 'closed') diagnostics.push(error.diagnostic)
      throw error
    }
  }

  const context: UpNuxtContext = Object.freeze({
    get phase() {
      return phase
    },
    get modules() {
      return Object.freeze([...modules.keys()])
    },
    get diagnostics() {
      return Object.freeze([...diagnostics])
    },
    capabilities: registry.reader(failureFor('@up-nuxt/kit')),
  })

  function register(name: string): UpModuleContext {
    const fail = failureFor(name)
    function assertCollecting() {
      if (phase !== 'collecting') {
        fail({ code: 'REGISTRATION_CLOSED', message: `Cannot register while Kit is ${phase}.` })
      }
    }
    assertCollecting()
    if (modules.has(name))
      fail({ code: 'DUPLICATE_MODULE', message: 'Module is already registered.' })
    const callbacks: Consumer[] = []
    modules.set(name, callbacks)
    const logger = useLogger(name)
    return {
      get phase() {
        return phase
      },
      get modules() {
        return context.modules
      },
      get diagnostics() {
        return context.diagnostics
      },
      capabilities: registry.forModule(name, fail),
      logger,
      onReady(callback) {
        assertCollecting()
        callbacks.push(callback)
      },
      warn(input) {
        const warning = diagnostic(name, 'warning', input)
        diagnostics.push(warning)
        logger.warn(formatDiagnostic(warning))
      },
      fail,
    }
  }

  nuxt.hook('modules:done', async () => {
    if (phase !== 'collecting') return
    phase = 'resolving'
    registry.seal()
    try {
      for (const [name, callbacks] of modules) {
        const reader = registry.reader(failureFor(name))
        for (const callback of callbacks) await nuxt.runWithContext(() => callback(reader))
        callbacks.length = 0
      }
      phase = 'ready'
    } catch (error) {
      abort()
      throw error
    }
  })

  function abort() {
    phase = 'failed'
    modules.clear()
    registry.clear()
  }

  nuxt.hook('close', () => {
    phase = 'closed'
    modules.clear()
    diagnostics.length = 0
    registry.clear()
  })

  return {
    protocol: KIT_PROTOCOL,
    context,
    register,
    abort,
    unregister(name: string) {
      modules.delete(name)
      registry.remove(name)
    },
  }
}

export function getCoordinator(nuxt: Nuxt) {
  const host = nuxt as Nuxt & { [slot]?: ReturnType<typeof createContext> }
  const current = host[slot]
  if (current === undefined) {
    const coordinator = createContext(nuxt)
    Object.defineProperty(host, slot, { value: coordinator })
    return coordinator
  }
  if (current.protocol !== KIT_PROTOCOL) {
    throw new UpNuxtError('@up-nuxt/kit', {
      code: 'INCOMPATIBLE_KIT_VERSION',
      message: `Expected Kit protocol ${KIT_PROTOCOL}, found ${current.protocol}. Align @up-nuxt/kit versions.`,
    })
  }
  return current
}

export function useUpNuxt(nuxt: Nuxt = useNuxt()): UpNuxtContext {
  return getCoordinator(nuxt).context
}
