import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { basename, delimiter, resolve } from 'node:path'

export async function browserExecutable(configured = process.env.UP_NUXT_BROWSER) {
  const candidates =
    configured && basename(configured) === configured
      ? (process.env.PATH ?? '')
          .split(delimiter)
          .filter(Boolean)
          .map((dir) => resolve(dir, configured))
      : configured
        ? [configured]
        : undefined
  for (const path of candidates ?? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ]) {
    try {
      await access(path, constants.X_OK)
      if ((await stat(path)).isFile()) return path
    } catch {
      /* Try the next system installation. */
    }
  }
  if (configured) throw new Error(`Cannot find an executable browser at ${configured}`)
}
