import { appendFileSync } from 'node:fs'
import { env } from 'node:process'

export const initialized = { database: 0, flaky: 0 }
export const lifecycle: string[] = []
export const initializationError = new Error('original fixture initialization')
export const reportResults: string[] = []

export function record(value: string) {
  lifecycle.push(value)
  console.info(`SERVICE_FIXTURE:${value}`)
  if (env.SERVICES_FIXTURE_LOG) {
    appendFileSync(env.SERVICES_FIXTURE_LOG, `SERVICE_FIXTURE:${value}\n`)
  }
}
