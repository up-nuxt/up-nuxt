# @up-nuxt/services

A Composition API for application services in Nuxt. Services are ordinary TypeScript factories that compose other services and declare how to release their resources. The core is functional, framework-independent, and initialized on demand.

**0.1.0.** Add `@up-nuxt/services` to your Nuxt `modules`. Put Vue application services in `app/services/` and Nitro server services in `server/services/`. The project and its Nuxt layers can each contribute services. The module installs the runtime plugins and generates typed accessors.

The module targets Nuxt 4.7.1 with Vite, Vue 3.5.47 and the Nitro 2 integration. The Node integration tests use Nitro 2.14.0, H3 1.15.11 and Node.js 24.22.2. Nitro 3, standalone Nitro and other deployment presets are outside this setup.

## API

Nuxt App and Nitro each provide these four functions and generated named accessors. Explicit imports work with auto-imports disabled. Use `#up-nuxt/services/app` for Vue code and `#up-nuxt/services/nitro` for Nitro code.

| Function                               | Contract                                                                                                                                |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `defineService(factory)`               | Defines a service with a synchronous factory. TypeScript infers the full argument tuple and returned value.                             |
| `useService('service-id')`             | Resolves a shared service in the current Nuxt App or Nitro runtime. The target factory must be callable without arguments.              |
| `createService('service-id', ...args)` | Constructs an independent instance. An active factory owns its children. Nuxt App also accepts an active Vue Effect Scope as the owner. |
| `onServiceDispose(callback)`           | Registers synchronous or asynchronous cleanup for the current service.                                                                  |

### Nuxt App

```ts
// app/services/counter.ts
export default defineService(() => {
  const count = ref(0)
  return { count: readonly(count), increment: () => ++count.value }
})

// app/services/score.ts
export default defineService((initial: number) => {
  const shared = useCounterService()
  const count = ref(initial)
  return {
    count: readonly(count),
    increment() {
      count.value++
      shared.increment()
    },
  }
})
```

```vue
<script setup lang="ts">
const shared = useCounterService()
const first = createScoreService(10)
const second = createService('score', 20)
</script>

<template>
  <button
    type="button"
    @click="first.increment()"
  >
    {{ first.count.value }}
  </button>
  <button
    type="button"
    @click="second.increment()"
  >
    {{ second.count.value }}
  </button>
  <p>Shared count {{ shared.count.value }}</p>
</template>
```

In this example, the component owns both scores. The shared counter survives component unmount and route navigation. A mounted component or a manually managed active `effectScope()` can own independent instances. A factory that creates another service takes ownership of that instance, even when a component triggered initialization.

Resolve shared services in component setup, composables with Nuxt context, plugins, route middleware, or `nuxtApp.runWithContext()`. A plugin that needs explicit ordering can declare `dependsOn: ['up-nuxt/services:app']`. An early lookup before startup gets a diagnostic. Obtain a service in setup before using it from a later callback. Independent creation needs an active owner at the moment of the call, including after any async boundary.

Factories can use Vue reactivity APIs, watchers and `onScopeDispose()` under a detached service scope. App-level Nuxt composables such as `useRuntimeConfig()` and `useState()` can run in the current Nuxt App context. Component lifecycle hooks, component-local injection and transient component state are outside the supported factory contract. A detached Vue scope still runs on the caller's synchronous component stack. Use arguments to pass component data into a service.

### Nitro

```ts
// server/services/counter.ts
export default defineService(() => {
  let count = 0
  onServiceDispose(() => {
    count = 0
  })
  return { value: () => count, increment: () => ++count }
})
```

```ts
// server/api/counter.post.ts
export default defineEventHandler(() => {
  return { count: useCounterService().increment() }
})
```

```ts
// server/api/counter.get.ts
import { useService } from '#up-nuxt/services/nitro'

export default defineEventHandler(() => {
  return { count: useService('counter').value() }
})
```

Both accessors use the same instance across requests to the same Nitro App. Importing or registering a definition leaves its factory untouched. The first shared lookup invokes the factory, and each independent creation invokes it again. Service methods can perform asynchronous work after the factory returns.

```ts
// server/services/processor.ts
export default defineService((prefix: string) => {
  return { run: (input: string) => `${prefix}: ${input}` }
})
```

```ts
// server/services/processing.ts
export default defineService(() => {
  const first = createProcessorService('first')
  const second = createService('processor', 'second')
  return { run: (input: string) => [first.run(input), second.run(input)] }
})
```

Resolve `useProcessingService()` inside a handler and pass per-request data to `run`. A shared factory should capture application-wide configuration only. Pass authentication, tenant, locale, headers or an H3 event to the method that needs them.

The framework-independent entry `@up-nuxt/services/runtime` also provides four functions. Its `useService(definition)` and `createService(definition, ...args)` compose service definitions inside a synchronous factory. Use the generated runtime entry for keyed resolution.

## Service files and generated accessors

Add `@up-nuxt/services` to your Nuxt `modules`, then put a default-exported service definition in a conventional services directory.

```text
app/services/music-brainz.ts           music-brainz       Nuxt App (browser and SSR)
app/services/audio/playback.client.ts  audio.playback     browser
app/services/request-info.server.ts    request-info       Nuxt SSR App
server/services/storage/index.ts       storage.index      Nitro
```

```ts
// app/services/audio/playback.client.ts
export default defineService((path: string, volume = 1, ...tags: string[]) => ({
  path,
  volume,
  tags,
}))
```

This declaration generates the following browser accessor type.

```ts
createAudioPlaybackService(path: string, volume?: number, ...tags: string[]): {
  path: string
  volume: number
  tags: string[]
}
```

Its shared accessor is typed as `never` because `path` is required. The same restriction applies to keyed shared resolution. Named App accessors resolve against the active App registry and report unavailable services at runtime. The generic `#up-nuxt/services/app` entry accepts universal IDs. Use `#up-nuxt/services/app/client` or `#up-nuxt/services/app/server` for generic IDs specific to the browser or Nuxt SSR.

The `/client` entry exports browser accessors and Vite resolves it only in the browser build. The `/server` entry exports SSR accessors and Vite resolves it only in the Nuxt SSR build. These checks apply in development, production and with auto-imports disabled. Both specifiers can appear in the same App TypeScript project, so plain TypeScript may accept an import that Vite rejects. In universal code, use a named accessor from the universal App entry behind an `import.meta.client` or `import.meta.server` guard. Use the Nitro entry for Nitro routes, middleware and plugins.

### Discovery and names

- Nuxt Kit resolves the App source and server directories for the project and its normal Nuxt layers. Each directory's optional `services/` subtree is scanned recursively. Identical physical roots in the same scope are scanned once. Layers have equal priority for service conflicts. The module uses Nuxt's layer directories and `serverDir`, with no extra scanning of arbitrary Nitro `scanDirs` or Features directories.
- Only lowercase `.ts` extensions are supported. JavaScript, `.mts`, `.cts`, declarations such as `.d.ts`, names with a `.test` or `.spec` segment, dotfiles, hidden directories, `node_modules`, `__tests__`, `__fixtures__`, and files excluded by Nuxt's ignore configuration are skipped. Discovery reads paths and metadata without evaluating service modules. Generated TypeScript checks that the default export is a service definition.
- Directory and filename segments must match `[a-z][a-z0-9]*(?:-[a-z0-9]+)*`. Digits are allowed after the leading letter. Repeated hyphens, underscores, uppercase, and additional dots are invalid. An optional App suffix `.client` or `.server` selects the environment and is removed from the ID. Nitro services use unsuffixed names. `index.ts` is literal: `storage/index.ts` becomes `storage.index`. There are no additional reserved stems beyond the naming grammar and generated-name collision rules.
- IDs join path segments with dots. Accessor names concatenate PascalCase words and use the `use…Service` and `create…Service` conventions. App and Nitro are separate naming spaces. Within each, duplicate IDs and names are errors, including `foo-bar.ts` versus `foo/bar.ts` and client-only versus SSR-only declarations with the same ID. The App has one naming space so it can generate unambiguous types for both builds.
- A configured source or server directory may resolve through an explicitly configured parent alias. The services directory itself and non-ignored symlinks below it are rejected. Repeated physical files, including hard links where the filesystem provides file identities, are rejected. Generated imports use escaped absolute paths with forward slashes. Spaces are supported. Paths with bundler query or fragment characters (`?` or `#`) and literal POSIX backslashes are rejected. Build output embeds resolved paths, so regenerate it after relocating the project.
- Restart the development server after adding, removing or renaming service files, including changes to their environment suffix, or after introducing or fixing a naming collision.

Future Features discovery needs to derive logical service IDs and accessor names from feature ancestry. Physical-root deduplication will need to preserve compatible aliases and diagnose registrations under incompatible feature prefixes, even when both point to the same directory.

### Generated artifacts and integration

Each browser or SSR Nuxt App owns its own container. Nitro owns a separate container. The internal artifacts under `buildDir/services/` describe separate registries for the browser, Nuxt SSR and Nitro. The Nitro startup plugin runs before configured and scanned server plugins, including layer plugins. Use plugin callbacks for service access.

Generated names are checked against Nuxt App and Nitro imports, including lower-priority registrations. App and Nitro can have identical service IDs with different result types. Nuxt's App type checker follows typed routes into Nitro source while also loading both sets of ambient declarations. An implicit call can infer the wrong registry in a Nitro route or typecheck in Vue code with no corresponding runtime binding. Use explicit imports from `#up-nuxt/services/app` and `#up-nuxt/services/nitro` when you need a guaranteed type contract. Implicit resolution remains available while the ambient type issue is open.

A service definition whose inferred result depends on generated accessor types can create a TypeScript inference cycle. Give the exported definition an explicit type, for example `ReturnType<typeof defineService<() => MyService>>`, or use an independently typed dependency. A factory return annotation alone can be insufficient.

## Identity and ownership

- The definition object is the shared cache key within a container. Registry keys referencing the same definition are aliases. Diagnostics use the first registered key. Separate definition objects and separate containers initialize independently.
- Every successful independent creation has its own lifecycle record, even when two factories return the same object, function, or primitive. A service factory owns its independent children. Calling a Nitro `create…Service` accessor or `createService` from a handler or another context without an active factory throws. Request ownership is deferred.
- Cleanup runs for every consumer before its shared dependencies and owned children. A shared dependency lives until the whole container shuts down. Each service runs its callbacks in reverse registration order. Unrelated branches can drain in either order. The core rejects circular initialization on the synchronous factory stack. An independent instance can use an already-initialized shared instance of the same definition.

### App lifecycle

- Every App service gets a detached Vue Effect Scope. The owner stops independent services during its Vue effect-stop phase, before native owner scope callbacks. Service resource callbacks registered with `onServiceDispose()` then run in reverse registration order per service, with consumers before independently owned children. A shorter-lived owner's cleanup leaves shared dependencies available. Application shutdown waits for outstanding individual resource cleanup before draining shared resources.
- A Vue unmount hook starts application cleanup. Vue does not await asynchronous callbacks from application unmount or scope stop. Browser refresh, tab closure and process termination can interrupt asynchronous cleanup.
- Each SSR render App binds to the request lifecycle. Nitro's `afterResponse` awaits cleanup, including async service callbacks. The Node response finish and close events cover early responses, error paths and disconnects that bypass the normal hook. Nitro-only responses record a closed marker. A late App starts closing synchronously before it can initialize services. Its cleanup completion is separate from the response's existing completion promise, and a late failure is reported without exposing its contents. Render and before-response hooks can still use App services while a response is being produced. Hosting that terminates the runtime or skips its response lifecycle can interrupt cleanup.
- Browser hydration starts separate service instances. Use Nuxt's `useState()` for serializable state that should cross hydration. Service results, resources and scopes stay in their originating runtime.

## Errors, rollback, and shutdown

- A factory failure throws the original error and rolls back that attempt and its owned resources. Failed descendants start their own rollback promptly. A failed shared attempt can retry after asynchronous rollback of its failed descendants has also settled. A shared lookup reports that rollback is pending in the meantime. Shared dependencies that initialized successfully remain container-owned.
- Shutdown starts synchronously, blocks new resolution and publication, and returns one completion promise for concurrent callers. It awaits pending rollback and then drains the live instance graph. Cleanup failures are collected in an `AggregateError` without interrupting other cleanup.
- Cleanup must never return or await shutdown of the same container, directly or indirectly. The core detects reentry during synchronous callback execution and thenable inspection. After a callback suspends, its shutdown call is indistinguishable from an external concurrent call and returns the same in-progress promise. Awaiting that promise from cleanup deadlocks. The rule also applies to cross-container cleanup that would form a shutdown cycle.

Nitro reports rollback cleanup failures as they occur through its `error` hook with the `up-nuxt/services` and `rollback` tags. The diagnostic includes the service ID. Raw initialization errors, cleanup errors and service values stay out of these diagnostics. A missing or failing hook falls back to one sanitized message on stderr. Successfully reported failures are released and omitted from shutdown aggregation. If both delivery paths fail, the core retains the failure for shutdown. Framework-independent containers without a reporter keep their previous behavior and surface rollback cleanup failures in the shutdown aggregate.

App rollback and scope-disposal failures report a sanitized message with the service ID through `console.error`, with `console.warn` as a fallback if the first sink throws. Service resource cleanup and other service scopes still run when a native Vue scope callback throws. Within that Vue scope, a thrown native callback can abort Vue's remaining callbacks or nested scopes. Keep Vue's native scope callbacks synchronous and register asynchronous resource cleanup with `onServiceDispose()`.

Vue can also abort the owner's effect-stop phase if an earlier watcher cleanup throws. In that case the App still tracks the independent service and disposes it at App shutdown. Keep owner watcher cleanups from throwing if resources must be released immediately on scope stop.

The Node fixture covers successful SSR, render and plugin errors, separate error-page rendering, redirects and client disconnect. The prerender fixture inlines Nuxt's separately built renderer because the pinned Nuxt/Nitro pair can otherwise externalize it and fail to resolve `#internal/nuxt/paths`, including in bare Nuxt. Streaming SSR, island rendering and other deployment presets have not been verified by this fixture.

Nitro owns shutdown. Its `close` hook blocks new resolution and awaits asynchronous cleanup, including pending rollback. A Node production server invokes this hook during graceful SIGTERM shutdown. Forced termination or a host that skips or cuts short the hook can interrupt cleanup.

## Synchronous factory and type limits

Factory composition APIs and cleanup registration require the current synchronous factory invocation. Promise continuations, queued microtasks, thenable inspection and cleanup callbacks run outside that context. Invalid context, missing definitions and prohibited reentry throw synchronously.

Factories must return synchronous values. The core rejects callable `then` members, including when a result type was erased to `unknown`. A result with a non-callable `then` member keeps its original identity.

Wrap unconstrained generic factories in a concrete synchronous factory to preserve useful parameter and result types. TypeScript's `Parameters` and `ReturnType` use the last visible overload rather than preserving overload relationships.

## Development

Run these commands from the workspace root with pnpm 12.26.0.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @up-nuxt/services test
pnpm dev:services
```

The playground demonstrates shared App state across routes, two component-owned scores, a browser-only countdown, the Nitro counter at `/api/counter` and owned processors at `/api/processing`. The integration suite looks for a system Chromium installation or uses the executable set in `SERVICES_BROWSER`. From the workspace root, `pnpm test:nuxt` requires Chromium. Use `pnpm --filter @up-nuxt/services test:nuxt` to allow a skip when no browser is installed. Restart the development server after structural changes to the registry. Live replacement of initialized service instances and Nitro request scopes are deferred.
