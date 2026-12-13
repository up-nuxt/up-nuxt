import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { constants } from 'node:fs'
import { access, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, delimiter, join, resolve } from 'node:path'

export async function browserExecutable() {
  const configured = process.env.SERVICES_BROWSER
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
}

export async function verifyAppBrowser(binary, url) {
  const profile = await mkdtemp(join(tmpdir(), 'services-browser-'))
  const browser = spawn(
    binary,
    [
      '--headless',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  const exited = once(browser, 'close')
  const ready = Promise.withResolvers()
  let browserLog = ''
  browser.stderr.on('data', (data) => {
    browserLog += String(data)
    const address = browserLog.match(/DevTools listening on ws:\/\/(127\.0\.0\.1:\d+)/)
    if (address) ready.resolve(address[1])
  })
  browser.once('error', ready.reject)
  const startup = setTimeout(
    () => ready.reject(new Error(browserLog || 'Chromium did not start.')),
    8000,
  )
  let page
  try {
    const address = await ready.promise
    const targets = await (await fetch(`http://${address}/json/list`)).json()
    page = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl)
    const connected = Promise.withResolvers()
    page.addEventListener('open', connected.resolve, { once: true })
    page.addEventListener(
      'error',
      () => connected.reject(new Error('Could not connect to Chromium.')),
      { once: true },
    )
    await connected.promise
    let sequence = 0
    const requests = new Map()
    const logs = []
    const errors = []
    page.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data)
      if (message.method === 'Runtime.consoleAPICalled')
        logs.push(message.params.args.map((item) => item.value).join(' '))
      if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails)
      if (!message.id) return
      const request = requests.get(message.id)
      requests.delete(message.id)
      if (message.error) request.reject(new Error(message.error.message))
      else request.resolve(message.result)
    })

    async function send(method, params = {}) {
      const id = ++sequence
      const result = Promise.withResolvers()
      requests.set(id, result)
      const timer = setTimeout(() => result.reject(new Error(`Timed out: ${method}`)), 10_000)
      try {
        page.send(JSON.stringify({ id, method, params }))
        return await result.promise
      } finally {
        clearTimeout(timer)
      }
    }
    async function evaluate(expression) {
      const answer = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      })
      const exception = answer.exceptionDetails
      if (exception) throw new Error(exception.exception?.description ?? exception.text)
      return answer.result.value
    }
    async function text(selector, expected) {
      await evaluate(`new Promise((resolve, reject) => {
        const deadline = performance.now() + 5000
        function check() {
          const value = document.querySelector(${JSON.stringify(selector)})?.textContent.trim()
          if (value === ${JSON.stringify(expected)}) return resolve(true)
          if (performance.now() > deadline) return reject(new Error('Value was ' + value))
          requestAnimationFrame(check)
        }
        check()
      })`)
    }
    function click(selector) {
      return evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
    }

    await send('Runtime.enable')
    await send('Page.enable')
    const loaded = Promise.withResolvers()
    page.addEventListener('message', ({ data }) => {
      if (JSON.parse(data).method === 'Page.loadEventFired') loaded.resolve()
    })
    await send('Page.navigate', { url: `${url}/?token=browser-ssr&audit=ambient` })
    const loading = setTimeout(() => loaded.reject(new Error('Fixture page did not load.')), 8000)
    try {
      await loaded.promise
    } finally {
      clearTimeout(loading)
    }
    await text('#ready', 'true')
    await text('#request', ':0')
    await text('#hydrated', '17')
    await text('#ambient-audit', 'missing-at-runtime')
    await click('#shared')
    await text('#observed', '1:2')
    await click('#toggle')
    await text('#first-owned', '10')
    await click('#first-owned')
    await text('#first-owned', '11')
    await text('#second-owned', '20')
    await click('#toggle')
    assert.equal(await evaluate('document.querySelector("#first-owned") === null'), true)
    await click('#navigate')
    await text('#other', '1:1')
    await click('#shared-other')
    await text('#other', '2:2')
    await click('#unmount')
    assert.equal(await evaluate('document.querySelector("#other") === null'), true)
    assert.equal(logs.filter((line) => line.includes('APP_FIXTURE:shared-cleaned:')).length, 1)
    assert.equal(logs.filter((line) => line.includes('APP_FIXTURE:layer-plugin')).length, 1)
    assert.equal(logs.filter((line) => line.includes('APP_FIXTURE:client-entry')).length, 1)
    assert.equal(
      logs.filter((line) => line.includes('APP_FIXTURE:owned-cleaned:browser-first')).length,
      1,
    )
    assert.equal(
      logs.filter((line) => line.includes('disposal failed for service "fixture-owned"')).length,
      1,
    )
    assert.doesNotMatch(
      logs.join('\n'),
      /SECRET_BROWSER_FIXTURE|Hydration completed but contains mismatches/,
    )
    assert.deepEqual(errors, [])
    console.log(
      'Chromium hydration, reactivity, navigation, scoped cleanup and App unmount passed.',
    )
  } finally {
    clearTimeout(startup)
    page?.close()
    browser.kill('SIGTERM')
    const kill = setTimeout(() => browser.kill('SIGKILL'), 4000)
    try {
      await exited
    } finally {
      clearTimeout(kill)
      await rm(profile, { recursive: true, force: true })
    }
  }
}
