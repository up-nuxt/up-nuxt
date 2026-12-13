import { computed, onScopeDispose, reactive, ref, watch } from 'vue'
import { defineService } from '@up-nuxt/services/runtime'

export default defineService(() => {
  const count = ref(0)
  const observed = ref(0)
  const state = reactive({ request: '' })
  const hydrated = useState('fixture-hydrated', () => 11)
  const doubled = computed(() => count.value * 2)
  watch(
    count,
    (value) => {
      observed.value = value
    },
    { flush: 'sync' },
  )
  onScopeDispose(() => {
    console.info(`APP_FIXTURE:shared-scope:${state.request}`)
  })
  onServiceDispose(async () => {
    await Promise.resolve()
    console.info(`APP_FIXTURE:shared-cleaned:${state.request}`)
  })
  return { count, observed, doubled, state, hydrated, increment: () => ++count.value }
})
