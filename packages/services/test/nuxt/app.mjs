import assert from 'node:assert/strict'
import { verifyAppBrowser } from './app-browser.mjs'
import { startServer } from './runtime.mjs'

export async function verifyNuxtApp(consumer, browser) {
  const server = await startServer(consumer)
  try {
    async function html(path, status = 200) {
      const response = await fetch(server.url + path, {
        headers: { accept: 'text/html' },
        signal: AbortSignal.timeout(8000),
        redirect: 'manual',
      })
      assert.equal(response.status, status, `${server.stdout}\n${server.stderr}`)
      return response.text()
    }

    const tokens = ['SSR-one', 'SSR-two', 'SSR-three']
    const responses = await Promise.all(tokens.map((token) => html(`/?token=${token}`)))
    for (const [index, token] of tokens.entries()) {
      assert.match(responses[index], new RegExp(`id="request">${token}:1<`))
      for (const other of tokens.filter((value) => value !== token))
        assert.doesNotMatch(responses[index], new RegExp(other))
      await server.waitForOutput(new RegExp(`APP_FIXTURE:shared-cleaned:${token}`))
    }
    assert.match(server.stdout, /APP_FIXTURE:layer-plugin/)
    await html('/?token=rollback')
    await server.waitForOutput(
      /APP_FIXTURE:rollback-scope[\s\S]*APP_FIXTURE:rollback-cleaned[\s\S]*APP_FIXTURE:original-rollback-error/,
    )
    assert.match(server.stderr, /rollback cleanup failed for service "fixture-rollback"/)
    assert.doesNotMatch(server.stdout + server.stderr, /SECRET_SSR_ROLLBACK/)

    for (const token of ['failed-plugin', 'failed-render']) {
      const body = await html(`/?token=${token}`, 500)
      assert.match(body, /id="error-page">Fixture error app/)
      await server.waitForOutput(new RegExp(`APP_FIXTURE:shared-cleaned:${token}`))
      await server.waitForOutput(new RegExp(`APP_FIXTURE:shared-cleaned:error-page-${token}`))
    }

    await html('/?token=redirect', 302)
    await server.waitForOutput(/APP_FIXTURE:shared-cleaned:redirect/)

    const abort = new AbortController()
    const interrupted = fetch(`${server.url}/?token=disconnect`, { signal: abort.signal })
    const aborted = assert.rejects(interrupted, { name: 'AbortError' })
    try {
      await server.waitForOutput(/APP_FIXTURE:ssr-ready:disconnect:1/)
    } finally {
      abort.abort()
    }
    await aborted
    await server.waitForOutput(/APP_FIXTURE:late-access-rejected/)
    await server.waitForOutput(/APP_FIXTURE:shared-cleaned:disconnect/)
    assert.doesNotMatch(server.stderr, /unhandledRejection/)
    for (const token of [...tokens, 'failed-plugin', 'failed-render', 'redirect', 'disconnect']) {
      assert.equal(
        server.stdout.match(new RegExp(`APP_FIXTURE:shared-cleaned:${token}\\n`, 'g'))?.length,
        1,
        server.stdout,
      )
      assert.match(
        server.stdout,
        new RegExp(
          `APP_FIXTURE:owned-cleaned:${token}[\\s\\S]*APP_FIXTURE:shared-cleaned:${token}`,
        ),
      )
    }

    if (browser) await verifyAppBrowser(browser, server.url)
    else console.log('Chromium browser tests skipped. Set SERVICES_BROWSER to run them.')
    console.log(
      'Nuxt App SSR request isolation, error pages, redirect and disconnect cleanup passed.',
    )
  } finally {
    const exit = await server.stop()
    assert.equal(exit.code, 0, exit.stderr)
  }
}
