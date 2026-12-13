# Up Nuxt

Use feature directories, shared state and scoped services in a Nuxt application. The `up-nuxt` module installs all three by default. Each module also works independently.

| Package                                | Purpose                                                 | Nuxt option     |
| -------------------------------------- | ------------------------------------------------------- | --------------- |
| [up-nuxt](packages/up-nuxt)            | Choose modules, presets and options                     | `up`            |
| [@up-nuxt/features](packages/features) | Discover feature components, pages and server resources | `feature`       |
| [@up-nuxt/states](packages/states)     | Share request-safe state with SSR hydration             | `states`        |
| [@up-nuxt/services](packages/services) | Manage service lifetimes in the app and Nitro           | `services`      |
| [@up-nuxt/kit](packages/kit)           | Build modules with shared Nuxt helpers and contracts    | Build time only |

## Try it locally

Use Node 24.15+ within the 24.x line or Node 26 and pnpm 12.26.0.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm dev
```

Open the URL printed by Nuxt. In the [combined playground](playgrounds/main), both counters use one state. A service formats the label. The component comes from a feature directory.

Run `pnpm dev:features`, `pnpm dev:states` or `pnpm dev:services` for the individual examples.

## Configure an application

Once the five packages are available from your registry, install `up-nuxt` in a Nuxt 4.7.1+ app on the 4.x line with Vue 3.5.

```ts
export default defineNuxtConfig({
  modules: ['up-nuxt'],
  up: {
    features: { pages: { enabled: true } },
  },
})
```

See the [module options](packages/up-nuxt/README.md) for presets and overrides. Keep state in `app/states` and services in `app/services` or `server/services`. Discovery of state and services inside features is planned for Milestone 2.2.

## Development

One workspace shares Nuxt versions, build tools and the lockfile. Each package ships its own files and version. See [Contributing](CONTRIBUTING.md) for tests and releases and [Adding a module](docs/adding-a-module.md) for the extension process.

[MIT](LICENSE)
