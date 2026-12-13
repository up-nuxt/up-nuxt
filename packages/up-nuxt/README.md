# up-nuxt

One Nuxt module for feature discovery, shared state and application services.
Version 0.1.0 targets Nuxt ^4.7.1, Vue ^3.5.0 and Node ^24.15.0 or ^26.0.0.
Services currently requires the Nitro 2 integration and targets Vite.

## Use in a Nuxt app

Once the package and its pinned dependencies are available from your registry,
install with `pnpm add up-nuxt`. For local development, see the checkout instructions below.

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['up-nuxt'],
})
```

The default preset enables all three modules with their own defaults.

| Option | Package | What to put in the app |
| --- | --- | --- |
| `up.features` | `@up-nuxt/features@0.1.1` | Components under `features/<name>/app/components/` |
| `up.states` | `@up-nuxt/states@1.1.2` | Shared composables in `app/states/` |
| `up.services` | `@up-nuxt/services@0.1.0` | Factories in `app/services/` or `server/services/` |

Feature-local state and service directories are outside this release.
Feature pages, composables, server resources and flags remain opt-in.

## Configuration

```ts
export default defineNuxtConfig({
  modules: ['up-nuxt'],
  up: {
    preset: 'minimal',
    features: {
      pages: { enabled: true },
      composables: { autoImport: true },
    },
    states: true,
    services: false,
  },
})
```

- Omit a key to inherit the preset. The `minimal` preset starts empty.
- Use `true` for defaults, or an object to enable a module with overrides.
  States and Services currently accept only empty objects as options.
- Use `false` to skip registration. Dependencies remain on disk.
- Use `up: false` to skip all managed modules.
- Import `ModuleOptions` from `up-nuxt` for shared TypeScript configuration.

Remove duplicate standalone entries from `modules` when migrating. Nuxt deduplicates
named registrations. A standalone registration stays active even if you disable
its key under `up`. For an active module, `up.features` overrides conflicting
fields in the standalone `feature` object and preserves the other fields.
Avoid specifying competing options in a standalone module tuple.

If your app uses `srcDir: '.'`, Features can report `OVERLAPPING_ROOTS`.
Use a separate `app/` directory, or set `up.features.roots.app` to `false`
to keep the general feature root.

## Develop locally

Use pnpm 12.26.0. Local overrides link four sibling repositories. Build
`../kit` first, then `../features`, `../nuxt-state` and `../services`.
Each repository manages its own dependencies and lockfile. The package
manifest pins versions for consumers.

The three modules register through `defineUpNuxtModule`. This package uses
Kit's re-export of `defineNuxtModule` to preserve the unscoped name `up-nuxt`.
Kit supplies build tooling only. Applications continue to supply Vue.

`pnpm test:package` rebuilds and packs all five checkouts. It installs the
archives in a temporary app using the local pnpm cache, checks the public
types and verifies the generated imports in a production build.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

The playground renders two instances of a discovered feature component.
Click either counter to update both. The state lives in `app/states` and a
service formats the label.

```sh
pnpm typecheck
pnpm test
pnpm typecheck:playground
pnpm build:playground
pnpm test:package
pnpm pack
```

## Register another module

1. Pin the package in `dependencies` and update the lockfile.
2. Import its public options type in `src/modules/index.ts`. Add its key to
   `ModuleOptionsByKey` and its package name to `registry`. Supply `configKey`
   if it differs from the name. Use `dependencies` for required active keys.
3. Keep the preset lists unchanged for opt-in additions. The public options
   type follows the registered keys automatically.
4. Test defaults, explicit selection, option forwarding and duplicate entries.
   Document the supported version and runtime requirements.
