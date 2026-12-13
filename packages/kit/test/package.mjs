import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const cwd = await mkdtemp(join(root, 'node_modules/kit-consumer-'))
try {
  execFileSync('pnpm', ['pack', '--pack-destination', cwd], { cwd: root, stdio: 'inherit' })
  const archive = (await readdir(cwd)).find((file) => file.endsWith('.tgz'))
  assert.ok(archive)
  const kit = join(cwd, 'node_modules/@up-nuxt/kit')
  await mkdir(kit, { recursive: true })
  execFileSync('tar', ['-xzf', join(cwd, archive), '--strip-components=1', '-C', kit])
  const pkg = JSON.parse(await readFile(join(kit, 'package.json'), 'utf8'))
  assert.equal(pkg.name, '@up-nuxt/kit')
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), [
    '@nuxt/devtools-kit',
    '@nuxt/kit',
    '@nuxt/schema',
  ])
  await writeFile(join(cwd, 'package.json'), JSON.stringify({ type: 'module', private: true }))
  await cp(join(root, 'test/types/consumer.ts'), join(cwd, 'consumer.ts'))
  execFileSync(
    process.execPath,
    [
      join(root, '../../node_modules/typescript/bin/tsc'),
      '--noEmit',
      '--strict',
      '--skipLibCheck',
      '--module',
      'NodeNext',
      '--target',
      'ES2024',
      'consumer.ts',
    ],
    { cwd, stdio: 'inherit' },
  )
  await cp(join(root, 'test/fixtures'), join(cwd, 'app-fixture'), {
    recursive: true,
    filter: (path) => !/\/(node_modules|\.nuxt|\.output)$/.test(path),
  })
  const config = join(cwd, 'app-fixture/nuxt.config.ts')
  await writeFile(
    config,
    `export default defineNuxtConfig({
    compatibilityDate: '2026-12-08',
    devtools: { enabled: false },
    telemetry: false,
    modules: ['./consumer.mjs', './provider.mjs'],
  })`,
  )
  execFileSync(
    process.execPath,
    [join(root, 'node_modules/nuxt/bin/nuxt.mjs'), 'prepare', 'app-fixture'],
    {
      cwd,
      stdio: 'inherit',
      env: { ...process.env, NUXT_TELEMETRY_DISABLED: '1' },
    },
  )
  const imports = await readFile(join(cwd, 'app-fixture/.nuxt/imports.d.ts'), 'utf8')
  assert.match(imports, /\buseProbe\b/)
  console.log('Packed Kit passed TypeScript and Nuxt import generation.')
} finally {
  await rm(cwd, { recursive: true, force: true })
}
