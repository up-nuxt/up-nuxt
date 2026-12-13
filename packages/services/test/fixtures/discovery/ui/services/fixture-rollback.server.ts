import { onScopeDispose } from 'vue'
import { defineService } from '@up-nuxt/services/runtime'

export const originalFailure = new Error('Fixture initial failure')

export default defineService(() => {
  const attempts = useState('fixture-rollback-attempts', () => 0)
  if (++attempts.value === 1) {
    onScopeDispose(() => {
      console.info('APP_FIXTURE:rollback-scope')
    })
    onServiceDispose(() => {
      console.info('APP_FIXTURE:rollback-cleaned')
      throw new Error('SECRET_SSR_ROLLBACK')
    })
    throw originalFailure
  }
  return attempts.value
})
