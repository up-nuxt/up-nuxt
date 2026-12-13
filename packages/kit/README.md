# @up-nuxt/kit

Build-time helpers for authors of Up Nuxt modules. Add Kit as a dependency of the
module. Applications install the modules they use. Kit has no Nuxt module entry
to add to an application's `modules` array.

Kit 0.1.0 uses Nuxt Kit and Schema 4.7.1, with Nuxt ^4.7.1 supplied by the
application. Use Node 24.15+ within 24.x or Node 26.x. Vue is a development
dependency for the Nuxt fixture. Import Vue directly in application runtime code
and declare it as a peer in modules that use it. Keep Kit out of client and
Nitro runtime imports.

## Provide build metadata

```ts
import { defineUpNuxtModule } from '@up-nuxt/kit'

export default defineUpNuxtModule({
  name: 'example-provider',
  configKey: 'exampleProvider',
  setup(_options, nuxt, up) {
    up.capabilities.provide('features:sources', [
      { featureId: 'demo', scope: 'app', directory: nuxt.options.srcDir },
    ])
  },
})
```

The example supplies synthetic data. Feature discovery, validation of physical paths
and decisions about ownership belong to the provider. Kit copies and freezes the
known fields of the feature scope records. It accepts app and server scopes.
A key has one provider per Nuxt instance. Await all work that produces capabilities
during setup. Returning false removes that module's contributions.

## Consume after setup

```ts
import { join } from 'node:path'
import { addImportsDir, defineUpNuxtModule } from '@up-nuxt/kit'

export default defineUpNuxtModule<{ enabled?: boolean }>({
  name: 'example-consumer',
  defaults: { enabled: true },
  setup(options, nuxt, up) {
    if (!options.enabled) return false
    up.onReady(({ get }) => {
      const scopes = get('features:sources') ?? []
      for (const scope of scopes) {
        if (scope.scope === 'app') addImportsDir(join(scope.directory, 'example'))
      }
    })
  },
})
```

Use `get` for optional inputs and `require` for required ones. Read through
`useUpNuxt(nuxt)` to inspect modules, phase, diagnostics and the read-only
capabilities. Kit prefixes a short kebab-case name with `@up-nuxt/`. The full
package name is the default config key. Defaults, compatibility metadata, hooks
and static or dynamic module dependencies use Nuxt's own module machinery.

## Lifecycle

1. **collecting** — Kit registers one coordinator during Nuxt dependency
   resolution. Providers publish values and consumers register callbacks in setup.
2. **resolving** — At `modules:done`, registration closes. The coordinator awaits
   callbacks in Nuxt context before Nuxt's imports scan. All inputs are already
   available. Avoid dependencies on side effects of other callbacks.
3. **ready** — The registry remains readable for subsequent build hooks.
4. **failed** — A failed wrapped setup or consumer aborts the build and discards
   the registry. Kit cannot roll back mutations made to Nuxt itself.
5. **closed** — Closing Nuxt clears the registry, callbacks and diagnostics.

The timing contract is tested on Nuxt 4.7.1 for modules declared directly and
through `moduleDependencies`. Install modules during initialization. Late dynamic
installation after `modules:done` is unsupported. Re-run the scan tests when
upgrading Nuxt.

A non-enumerable symbol on the Nuxt instance shares the coordinator across
physical copies of Kit. Incompatible protocol versions fail explicitly.
No project data is stored in a process-wide registry or in runtime config.

## Extend the contract

```ts
import type {} from '@up-nuxt/kit/contracts'

declare module '@up-nuxt/kit/contracts' {
  interface UpNuxtCapabilities {
    'example:items': readonly string[]
  }
}
```

Share the augmentation between providers and consumers. Providers own validation
and immutability for custom values. Undefined is reserved for an absent capability.

Use `up.logger` for ordinary messages, `up.warn({ code, message, paths })` for
a recorded warning and `up.fail({ code, message })` for a fatal diagnostic.
`UpNuxtError.diagnostic` includes the owner, severity and optional feature ID.

## DevTools

Import `onDevtoolsReady` and `NUXT_DEVTOOLS_GROUP_ID` from
`@up-nuxt/kit/devtools` inside the enabled inspector path. The default
entry stays independent of DevTools. Module Builder is shared at the
workspace root and only runs during development and packaging.

## Development

Run these commands from the workspace root with pnpm 12.26.0.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @up-nuxt/kit test
```
