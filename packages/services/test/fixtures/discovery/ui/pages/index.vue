<script setup lang="ts">
import { useService as resolveAppService } from '#up-nuxt/services/app'

defineOptions({ name: 'FixtureHomePage' })

const route = useRoute()
const app = useNuxtApp()
const counter = useFixtureCounterService()
const firstRender = useState(
  'fixture-first-render',
  () => `${counter.state.request}:${counter.count.value}`,
)
const visible = ref(false)
const mounted = ref(false)
const ambientResult = ref('')
if (counter !== resolveAppService('fixture-counter'))
  throw new Error('App accessor identity mismatch.')
if (import.meta.server && useRequestInfoService() !== 'APP_SSR_ONLY_SENTINEL')
  throw new Error('Missing SSR service')
if (import.meta.server && route.query.token === 'failed-render')
  throw new Error('Fixture render failure')
onMounted(() => {
  mounted.value = true
  if (import.meta.client && createAudioPlaybackService('/guarded').path !== '/guarded')
    throw new Error('Missing browser service')
  if (route.query.audit === 'ambient') {
    // Reproduce SVC-005: a Nitro-only global type is visible here, but Vite never imports it.
    try {
      ambientResult.value = useAliasService().label
    } catch (error) {
      if (!(error instanceof ReferenceError)) throw error
      ambientResult.value = 'missing-at-runtime'
    }
  }
})
</script>

<template>
  <main>
    <p id="ready">{{ mounted }}</p>
    <p id="request">
      {{ mounted ? `${counter.state.request}:${counter.count.value}` : firstRender }}
    </p>
    <p id="hydrated">{{ counter.hydrated.value }}</p>
    <p id="ambient-audit">{{ ambientResult }}</p>
    <p id="observed">{{ mounted ? `${counter.observed.value}:${counter.doubled.value}` : '' }}</p>
    <button
      id="shared"
      type="button"
      @click="counter.increment()"
    >
      Increment
    </button>
    <button
      id="toggle"
      type="button"
      @click="visible = !visible"
    >
      Toggle owned services
    </button>
    <FixtureOwners v-if="visible" />
    <NuxtLink
      id="navigate"
      to="/other"
      >Other</NuxtLink
    >
    <button
      id="unmount"
      type="button"
      @click="app.vueApp.unmount()"
    >
      Unmount
    </button>
  </main>
</template>
