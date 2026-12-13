import assert from 'node:assert/strict'
import { basename, dirname } from 'node:path'
import { test } from 'node:test'
import { browserExecutable } from './browser.ts'

test('browser lookup accepts an absolute executable and a command on PATH', async (t) => {
  const previous = process.env.PATH
  t.after(() => {
    process.env.PATH = previous
  })
  process.env.PATH = dirname(process.execPath)
  assert.equal(await browserExecutable(process.execPath), process.execPath)
  assert.equal(await browserExecutable(basename(process.execPath)), process.execPath)
})

test('an explicitly configured browser must be an executable file', async () => {
  await assert.rejects(browserExecutable(dirname(process.execPath)), /Cannot find an executable/)
  await assert.rejects(browserExecutable('missing-up-nuxt-browser'), /Cannot find an executable/)
})
