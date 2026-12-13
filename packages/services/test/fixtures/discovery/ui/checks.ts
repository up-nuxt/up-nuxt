import type { BrowserAccessors, SsrAccessors } from '#up-nuxt/services/app-types'
import type { Container as BrowserContainer } from '#build/services/browser'
import type { Container as SsrContainer } from '#build/services/ssr'
import type * as AppImports from '#build/imports'
import {
  createService as createExplicit,
  useService as useExplicit,
  useDatabaseService,
} from '#up-nuxt/services/app'
import { useService as useClientService } from '#up-nuxt/services/app/client'
import { createService as createSsrService } from '#up-nuxt/services/app/server'

export function checkAppTypes(
  browser: BrowserAccessors,
  ssr: SsrAccessors,
  browserContainer: BrowserContainer,
  ssrContainer: SsrContainer,
) {
  const appNamed: 'app' = useAuditValueService().runtime
  const appGeneric: 'app' = useService('audit-value').runtime
  const appExplicit: 'app' = useExplicit('audit-value').runtime
  const appNamedInput: string = createAuditValueService('app').input
  const appGenericInput: string = createService('audit-value', 'app').input
  const appExplicitInput: string = createExplicit('audit-value', 'app').input
  // @ts-expect-error The App factory accepts a string even with a same-named Nitro service.
  createExplicit('audit-value', 42)
  void [appNamed, appGeneric, appExplicit, appNamedInput, appGenericInput, appExplicitInput]
  const database: 'APP_UNIVERSAL_SENTINEL' = browser.useDatabaseService().label
  const fingerprint: { generate: () => Promise<'FINGERPRINT_SERVICE_SENTINEL'> } =
    browser.useFingerprintService()
  const fingerprintResult: Promise<'FINGERPRINT_SERVICE_SENTINEL'> = browser
    .createFingerprintService()
    .generate()
  const player: { path: string; volume: number; tags: string[] } =
    browser.createAudioPlaybackService('/a', undefined, 'tag')
  const defaultVolume: number = browser.createAudioPlaybackService('/a').volume
  const library: string | undefined = browser.useLibraryService().genre
  const request: 'APP_SSR_ONLY_SENTINEL' = ssr.useRequestInfoService()
  const genericDatabase: 'APP_UNIVERSAL_SENTINEL' = browserContainer.use('database').label
  const genericPlayer: string = browserContainer.create('audio.playback', '/a').path
  const genericSsr: 'APP_SSR_ONLY_SENTINEL' = ssrContainer.use('request-info')
  const regularDefinition = defineService(() => database)
  // @ts-expect-error The shared accessor requires a zero-argument factory.
  browser.useAudioPlaybackService()
  // @ts-expect-error The generated independent accessor requires the path.
  browser.createAudioPlaybackService()
  // @ts-expect-error The path must be a string.
  browser.createAudioPlaybackService(42)
  // @ts-expect-error Rest arguments must be strings.
  browser.createAudioPlaybackService('/a', 1, 42)
  // @ts-expect-error Browser registry excludes SSR-only services.
  browser.useRequestInfoService()
  // @ts-expect-error SSR registry excludes browser-only services.
  ssr.createAudioPlaybackService('/a')
  // @ts-expect-error The generic key must exist.
  browserContainer.use('missing')
  // @ts-expect-error The generic shared accessor rejects required parameters.
  browserContainer.use('audio.playback')
  // @ts-expect-error Every possible factory must accept zero arguments for shared access.
  browser.useConditionalService()
  // @ts-expect-error Nitro accessors are absent from the actual Nuxt App imports module.
  type _NitroAccessor = typeof AppImports.useAliasService
  const operational: 'APP_UNIVERSAL_SENTINEL' = useExplicit('database').label
  const named: 'APP_UNIVERSAL_SENTINEL' = useDatabaseService().label
  // @ts-expect-error Nitro-only ID is excluded.
  useExplicit('alias')
  // @ts-expect-error Environment-specific IDs require the corresponding App entry.
  useExplicit('request-info')
  // @ts-expect-error SSR-only ID is excluded from the strict client entry.
  useClientService('request-info')
  // @ts-expect-error Browser-only ID is excluded from the strict SSR entry.
  createSsrService('audio.playback', '/a')
  void [operational, named]
  return {
    database,
    fingerprint,
    fingerprintResult,
    player,
    defaultVolume,
    library,
    request,
    genericDatabase,
    genericPlayer,
    genericSsr,
    regularDefinition,
  }
}
