import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { stripVTControlCharacters } from 'node:util'

export async function startServer(directory, options = {}) {
  const started = Promise.withResolvers()
  const exited = Promise.withResolvers()
  // Nitro shortens dev worker shutdown in test and CI environments.
  const inherited = options.dev
    ? {
        PATH: process.env.PATH,
        TMPDIR: process.env.TMPDIR,
        TEMP: process.env.TEMP,
        SystemRoot: process.env.SystemRoot,
      }
    : process.env
  const env = {
    ...inherited,
    NUXT_TELEMETRY_DISABLED: '1',
    NITRO_HOST: '127.0.0.1',
    NITRO_PORT: '0',
    NITRO_SHUTDOWN_TIMEOUT: options.dev ? '4' : '4000',
    SERVICES_FIXTURE_LOG: options.log,
  }
  const args = options.dev
    ? [
        options.dev,
        'dev',
        directory,
        '--host',
        '127.0.0.1',
        '--port',
        '0',
        '--no-fork',
        '--no-tui',
        '--no-takeover',
      ]
    : [join(directory, '.output/server/index.mjs')]
  const child = spawn(process.execPath, args, {
    cwd: directory,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  const timer = setTimeout(
    () => started.reject(new Error(`Server did not start.\n${stdout}\n${stderr}`)),
    15_000,
  )
  function read(chunk) {
    stdout += stripVTControlCharacters(String(chunk))
    const address = stdout.match(/http:\/\/127\.0\.0\.1:(\d+)/)
    if (address && Number(address[1]) > 0 && (!options.dev || stdout.includes('Ready in'))) {
      started.resolve(address[0])
    }
  }
  child.stdout.on('data', read)
  child.stderr.on('data', (data) => {
    stderr += String(data)
  })
  child.once('error', (error) => {
    started.reject(error)
    exited.resolve({ error, stdout, stderr })
  })
  child.once('close', (code, signal) => {
    started.reject(
      new Error(`Server exited before startup (${code}, ${signal}).\n${stdout}\n${stderr}`),
    )
    exited.resolve({ code, signal, stdout, stderr })
  })
  try {
    const url = await started.promise
    return {
      url,
      get stdout() {
        return stdout
      },
      get stderr() {
        return stderr
      },
      async waitForOutput(pattern) {
        if (pattern.test(stdout)) return
        const found = Promise.withResolvers()
        const check = () => {
          if (pattern.test(stdout)) found.resolve()
        }
        child.stdout.on('data', check)
        const timeout = setTimeout(
          () => found.reject(new Error(`Missing server output ${pattern}\n${stdout}\n${stderr}`)),
          8000,
        )
        try {
          await found.promise
        } finally {
          clearTimeout(timeout)
          child.stdout.off('data', check)
        }
      },
      async request(path, method = 'GET') {
        const response = await fetch(url + path, { method, signal: AbortSignal.timeout(10_000) })
        const body = await response.text()
        assert.equal(response.status, 200, body)
        return JSON.parse(body)
      },
      async stop() {
        child.kill('SIGTERM')
        const kill = setTimeout(() => child.kill('SIGKILL'), 7000)
        try {
          return await exited.promise
        } finally {
          clearTimeout(kill)
        }
      },
    }
  } catch (error) {
    child.kill('SIGKILL')
    await exited.promise
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function values(stdout, prefix) {
  return stdout.split('\n').filter((line) => line.includes(prefix))
}

export async function verifyNitroRuntime(consumer) {
  const first = await startServer(consumer)
  let second
  let firstExit
  try {
    assert.match(first.stdout, /SERVICE_FIXTURE:plugin:1/)
    assert.match(first.stdout, /SERVICE_FIXTURE:layer-plugin:1/)
    assert.doesNotMatch(first.stdout, /SERVICE_FIXTURE:database:initialized/)
    const concurrent = await Promise.all(
      Array.from({ length: 5 }, () => first.request('/api/service-state')),
    )
    assert.deepEqual(
      concurrent.map((response) => response.count).sort((a, b) => a - b),
      [1, 2, 3, 4, 5],
    )
    for (const response of concurrent)
      assert.deepEqual(
        { same: response.same, initialized: response.initialized, label: response.label },
        { same: true, initialized: 1, label: 'NITRO_ONLY_SENTINEL' },
      )
    assert.equal((await first.request('/api/service-state')).count, 6)

    const owned = await first.request('/api/service-ownership')
    assert.deepEqual(owned, {
      denied: true,
      left: ['left', 1, 2],
      right: ['right', 1],
      shared: true,
      cleanupFails: true,
    })

    const failed = await first.request('/api/service-failure')
    assert.equal(failed.original, true)
    assert.match(failed.cycles[0], /cycle-a -> cycle-b -> cycle-a/)
    assert.match(failed.cycles[1], /cycle-direct -> cycle-direct/)
    assert.equal(failed.shared, 'NITRO_ONLY_SENTINEL')
    let retry
    for (let attempt = 0; attempt < 30; attempt++) {
      retry = await first.request('/api/service-failure')
      if (retry.outcome === 'recovered' && retry.reportResults.length === 4) break
    }
    assert.equal(retry.outcome, 'recovered')
    assert.equal(retry.attempts, 2)
    assert.deepEqual(
      retry.reportResults.toSorted(),
      ['disposal blocked', 'disposal blocked', 'resolution blocked', 'resolution blocked'],
      first.stdout,
    )
    assert.equal(values(first.stdout, 'SERVICE_FIXTURE:report:rollback:').length, 2)

    second = await startServer(consumer)
    assert.doesNotMatch(second.stdout, /SERVICE_FIXTURE:database:initialized/)
    assert.equal((await second.request('/api/service-state')).count, 1)
    assert.deepEqual(await second.request('/api/service-close?rollback', 'POST'), { closed: true })
    assert.deepEqual(await second.request('/api/service-close', 'POST'), { closed: true })

    firstExit = await first.stop()
    assert.equal(firstExit.code, 0, firstExit.stderr)
    assert.doesNotMatch(firstExit.stderr + firstExit.stdout, /SECRET_FIXTURE_/)
    assert.equal(values(firstExit.stderr, 'Rollback cleanup failed for service "flaky".').length, 1)
    const ordered = firstExit.stdout
    assert.match(ordered, /SERVICE_FIXTURE:shutdown:blocked/)
    assert.match(
      ordered,
      /SERVICE_FIXTURE:parent:cleanup[\s\S]*SERVICE_FIXTURE:worker:right:start[\s\S]*SERVICE_FIXTURE:worker:right:end[\s\S]*SERVICE_FIXTURE:worker:left:start[\s\S]*SERVICE_FIXTURE:worker:left:end[\s\S]*SERVICE_FIXTURE:database:cleanup/,
    )
    assert.equal(values(ordered, 'SERVICE_FIXTURE:database:cleanup').length, 1)
    assert.equal(values(ordered, 'SERVICE_FIXTURE:report:rollback:').length, 2)
    assert.equal(values(ordered, 'SERVICE_FIXTURE:report:shutdown:').length, 1)
  } finally {
    if (!firstExit) await first.stop()
    if (second) {
      const result = await second.stop()
      assert.equal(result.code, 0, result.stderr)
      assert.equal(values(result.stdout, 'SERVICE_FIXTURE:database:cleanup').length, 1)
      assert.match(
        result.stdout,
        /SERVICE_FIXTURE:flaky:async-cleanup[\s\S]*SERVICE_FIXTURE:worker:failed-child:end[\s\S]*SERVICE_FIXTURE:database:cleanup/,
      )
      assert.equal(values(result.stdout, 'SERVICE_FIXTURE:report:rollback:').length, 2)
    }
  }
  console.log(
    'Production Nitro HTTP resolution, ownership, rollback reporting, concurrent close and SIGTERM cleanup passed.',
  )
}

export async function verifyNitroDevRestart(consumer, nuxt) {
  const route = join(consumer, 'backend/api/service-state.get.ts')
  const routeSource = await readFile(route, 'utf8')
  async function checkApp(server, token) {
    const response = await fetch(`${server.url}/?token=${token}`, {
      headers: { accept: 'text/html' },
      signal: AbortSignal.timeout(8000),
    })
    assert.equal(response.status, 200, server.stdout + server.stderr)
    assert.match(await response.text(), new RegExp(`id="request">${token}:1<`))
    await server.waitForOutput(new RegExp(`APP_FIXTURE:shared-cleaned:${token}`))
  }
  for (let boot = 0; boot < 2; boot++) {
    const log = join(consumer, `.services-dev-${boot}.log`)
    const server = await startServer(consumer, { dev: nuxt, log })
    let result
    try {
      assert.equal((await server.request('/api/service-state')).count, 1)
      const current = await readFile(log, 'utf8')
      assert.equal(values(current, 'SERVICE_FIXTURE:plugin:1').length, 1, current)
      assert.equal(values(current, 'SERVICE_FIXTURE:database:initialized').length, 1, current)
      await checkApp(server, `SSR-dev-${boot}`)
      if (boot === 0) {
        await writeFile(
          route,
          routeSource.replace('label: generic.label,', "label: 'REBUILT_NITRO_WORKER',"),
        )
        const deadline = Date.now() + 10_000
        let events = current
        while (Date.now() < deadline) {
          events = await readFile(log, 'utf8')
          if (
            values(events, 'SERVICE_FIXTURE:database:cleanup').length === 1 &&
            values(events, 'SERVICE_FIXTURE:plugin:1').length === 2
          )
            break
          await delay(50)
        }
        assert.equal(values(events, 'SERVICE_FIXTURE:database:cleanup').length, 1, events)
        assert.equal(values(events, 'SERVICE_FIXTURE:plugin:1').length, 2, events)
        const reloaded = await server.request('/api/service-state')
        assert.equal(reloaded.label, 'REBUILT_NITRO_WORKER')
        assert.equal(reloaded.count, 1)
        await checkApp(server, 'SSR-dev-rebuilt')
      }
    } finally {
      result = await server.stop()
      if (boot === 0) await writeFile(route, routeSource)
    }
    assert.equal(result.code, 0, result.stdout + result.stderr)
    const current = await readFile(log, 'utf8')
    assert.equal(
      values(current, 'SERVICE_FIXTURE:database:cleanup').length,
      boot === 0 ? 2 : 1,
      current,
    )
  }
  console.log(
    'Nuxt dev worker replacement and server restart dispose old containers and use fresh state.',
  )
}

export async function verifyExplicitRuntime(consumer) {
  const server = await startServer(consumer)
  try {
    assert.deepEqual(await server.request('/api/count'), { count: 1, same: true })
    assert.deepEqual(await server.request('/api/count'), { count: 2, same: true })
    const app = await fetch(server.url, { signal: AbortSignal.timeout(8000) })
    assert.equal(app.status, 200, server.stdout + server.stderr)
    assert.match(await app.text(), /<div>EXPLICIT_APP_SERVICE<\/div>/)
  } finally {
    const result = await server.stop()
    assert.equal(result.code, 0, result.stderr)
  }
  console.log('Explicit App and Nitro imports with both auto-import contexts disabled passed.')
}
