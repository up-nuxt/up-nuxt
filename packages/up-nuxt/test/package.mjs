import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const project = resolve(import.meta.dirname, '..')
const cwd = await mkdtemp(join(tmpdir(), 'up-nuxt-consumer-'))
const manifest = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'))
const env = { ...process.env, NUXT_TELEMETRY_DISABLED: '1' }

function run(args, directory = cwd) {
  execFileSync('pnpm', args, { cwd: directory, env, stdio: 'inherit', timeout: 120_000 })
}

try {
  const overrides = {}
  for (const name of Object.keys(manifest.dependencies)) {
    const dir = await realpath(join(project, 'node_modules', name))
    const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
    assert.equal(pkg.name, name)
    const archive = name.split('/').pop() + '.tgz'
    run(['pack', '--out', join(cwd, archive)], dir)
    overrides[name] = 'file:./' + archive
  }
  run(['pack', '--out', join(cwd, 'up-nuxt.tgz')], project)

  // Only the umbrella and the app's own peers are direct dependencies.
  const version = async (name) =>
    JSON.parse(await readFile(join(project, 'node_modules', name, 'package.json'), 'utf8')).version
  const nuxt = await version('nuxt')
  const vue = await version('vue')
  await writeFile(
    join(cwd, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      dependencies: { 'up-nuxt': 'file:./up-nuxt.tgz', nuxt, vue },
    }),
  )
  await writeFile(join(cwd, 'pnpm-workspace.yaml'), JSON.stringify({ overrides }))
  for (const dir of ['app', 'features']) {
    await cp(join(project, '../../playgrounds/main', dir), join(cwd, dir), { recursive: true })
  }
  await writeFile(
    join(cwd, 'nuxt.config.ts'),
    `export default defineNuxtConfig({
    modules: ['up-nuxt'],
    compatibilityDate: '2026-12-08',
    devtools: false,
    telemetry: false,
    nitro: { preset: 'node-listener' },
  })`,
  )
  run(['install', '--ignore-scripts', '--prefer-offline'])
  await cp(join(project, 'test/unit/options.ts'), join(cwd, 'options.ts'))
  execFileSync(
    process.execPath,
    [
      join(project, '../../node_modules/typescript/bin/tsc'),
      '--strict',
      '--noEmit',
      '--skipLibCheck',
      '--module',
      'NodeNext',
      '--target',
      'ES2024',
      'options.ts',
    ],
    { cwd, stdio: 'inherit' },
  )
  run(['exec', 'nuxt', 'build'])
  for (const [file, names] of [
    ['imports.d.ts', ['useCounter', 'useLabelService']],
    ['components.d.ts', ['DemoCounter']],
  ]) {
    const declarations = await readFile(join(cwd, '.nuxt', file), 'utf8')
    for (const name of names) assert.ok(declarations.includes(name), name)
  }
  console.log('Packed modules passed consumer type checks, Nuxt build and import generation.')
} finally {
  await rm(cwd, { recursive: true, force: true })
}
