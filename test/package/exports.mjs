import assert from 'node:assert/strict'
import module from '@up-nuxt/services'
import * as runtime from '@up-nuxt/services/runtime'

assert.equal((await module.getMeta()).name, '@up-nuxt/services')
assert.deepEqual(Object.keys(runtime).sort(), ['createService', 'defineLazyService', 'defineService', 'onServiceDispose', 'useService'])
assert.equal(typeof runtime.defineService(() => 42), 'object')
await assert.rejects(import('@up-nuxt/services/runtime/core/container.js'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
process.stdout.write('Built package ESM and exports passed.\n')
