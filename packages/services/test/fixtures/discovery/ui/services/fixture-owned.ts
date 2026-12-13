import { onScopeDispose, ref } from 'vue'
import { defineService } from '@up-nuxt/services/runtime'

export default defineService((name: string, initial = 0) => {
  const count = ref(initial)
  onScopeDispose(() => {
    console.info(`APP_FIXTURE:owned-scope:${name}`)
  })
  onServiceDispose(async () => {
    await Promise.resolve()
    console.info(`APP_FIXTURE:owned-cleaned:${name}`)
    if (name === 'browser-failure') throw new Error('SECRET_BROWSER_FIXTURE')
  })
  return { name, count, increment: () => ++count.value }
})
