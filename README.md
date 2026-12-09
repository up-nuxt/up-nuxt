# @up-nuxt/services

A Composition API for application services in Nuxt. Services are ordinary TypeScript factories that compose other services and declare how to release their resources. The core is functional, framework-independent, and initialized on demand.

**0.1.0 Nitro runtime.** Add `@up-nuxt/services` to your Nuxt `modules`. Nitro discovers `server/services/` in your project and its Nuxt layers and provides typed service accessors. Nuxt App discovery and type generation are available. The runtime adapter for Vue in the browser and in Nuxt SSR is planned for Milestone 4.

The module supports Nuxt 4.7.1 with the Nitro 2 integration. The integration tests use Nitro 2.14.0, H3 1.15.11 and Node.js 24.22.2. They exercise the `node-server` production preset, Nuxt development and Nitro prerender. Nitro 3, standalone Nitro and other deployment presets are outside the verified setup.

## API

Nitro provides these four functions as auto-imports. You can also import the same functions and named accessors from `#up-nuxt/services/nitro`, including when Nitro auto-imports are disabled.

| Function | Contract |
| --- | --- |
| `defineService(factory)` | Defines a service with a synchronous factory. TypeScript infers the full argument tuple and returned value. |
| `useService('service-id')` | Resolves a shared service inside a Nitro handler, utility, middleware, plugin callback or service factory. The target factory must be callable without arguments. |
| `createService('service-id', ...args)` | Constructs an independent child owned by the active synchronous service factory. |
| `onServiceDispose(callback)` | Registers synchronous or asynchronous cleanup for the current service. |

```ts
// server/services/counter.ts
export default defineService(() => {
  let count = 0
  onServiceDispose(() => { count = 0 })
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

The framework-independent entry `@up-nuxt/services/runtime` also provides four functions. Its `useService(definition)` and `createService(definition, ...args)` compose service definitions inside a synchronous factory. Use the generated Nitro entry when resolving by ID or from a handler.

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
  path, volume, tags,
}))
```

This App declaration generates the following browser accessor type for the future App adapter.

```ts
createAudioPlaybackService(path: string, volume?: number, ...tags: string[]): {
  path: string
  volume: number
  tags: string[]
}
```

Its shared accessor is typed as `never` because `path` is required. The same restriction applies to keyed shared resolution. Generated accessors have synchronous result types. Nuxt auto-imports `defineService` in the enabled App and Nitro environments.

### Discovery and names

- Nuxt Kit resolves the App source and server directories for the project and its normal Nuxt layers. Each directory's optional `services/` subtree is scanned recursively. Identical physical roots in the same scope are scanned once. Layers have equal priority for service conflicts. The module uses Nuxt's layer directories and `serverDir`, with no extra scanning of arbitrary Nitro `scanDirs` or Features directories.
- Only lowercase `.ts` extensions are supported. JavaScript, `.mts`, `.cts`, declarations such as `.d.ts`, names with a `.test` or `.spec` segment, dotfiles, hidden directories, `node_modules`, `__tests__`, `__fixtures__`, and files excluded by Nuxt's ignore configuration are skipped. Discovery reads paths and metadata without evaluating service modules. Generated TypeScript checks that the default export is a service definition.
- Directory and filename segments must match `[a-z][a-z0-9]*(?:-[a-z0-9]+)*`. Digits are allowed after the leading letter. Repeated hyphens, underscores, uppercase, and additional dots are invalid. An optional App suffix `.client` or `.server` selects the environment and is removed from the ID. Nitro services use unsuffixed names. `index.ts` is literal: `storage/index.ts` becomes `storage.index`. There are no additional reserved stems beyond the naming grammar and generated-name collision rules.
- IDs join path segments with dots. Accessor names concatenate PascalCase words and use the `use…Service` and `create…Service` conventions. App and Nitro are separate naming spaces. Within each, duplicate IDs and names are errors, including `foo-bar.ts` versus `foo/bar.ts` and client-only versus SSR-only declarations with the same ID. The App has one naming space so it can generate unambiguous types for both builds.
- A configured source or server directory may resolve through an explicitly configured parent alias. The services directory itself and non-ignored symlinks below it are rejected. Repeated physical files, including hard links where the filesystem provides file identities, are rejected. Generated imports use escaped absolute paths with forward slashes. Spaces are supported. Paths with bundler query or fragment characters (`?` or `#`) and literal POSIX backslashes are rejected. Build output embeds resolved paths, so regenerate it after relocating the project.
- Restart the development server after adding, removing or renaming service files, including changes to their environment suffix, or after introducing or fixing a naming collision.

### Generated artifacts and integration

The internal artifacts under `buildDir/services/` describe separate registries for the browser, Nuxt SSR and Nitro. Only Nitro starts a runtime container. Its automatically installed startup plugin binds the registry to the actual Nitro App and runs before configured and scanned server plugins, including layer plugins. Resolve services in plugin callbacks or handlers. Module-scope resolution and access from a plugin forced to run earlier produce a startup diagnostic.

Generated names are checked against known Nuxt App imports, including composables, utilities, presets and module registrations, and against configured and resolved Nitro imports, including server utilities. When auto-imports are disabled, import explicitly from the Nitro entry in server code. Nuxt includes Nitro ambient types in its App checker to infer typed routes. Vue code has no access to the Nitro runtime entry or its auto-imports, including during SSR.

A service definition whose inferred result depends on generated accessor types can create a TypeScript inference cycle. Give the exported definition an explicit type, for example `ReturnType<typeof defineService<() => MyService>>`, or use an independently typed dependency. A factory return annotation alone can be insufficient.

## Identity and ownership

- The definition object is the shared cache key within a container. Registry keys referencing the same definition are aliases. Diagnostics use the first registered key. Separate definition objects and separate containers initialize independently.
- Every successful independent creation has its own lifecycle record, even when two factories return the same object, function, or primitive. A service factory owns its independent children. Calling a Nitro `create…Service` accessor or `createService` from a handler or another context without an active factory throws. Request ownership is deferred.
- Cleanup runs for every consumer before its shared dependencies and owned children. A shared dependency lives until the whole container shuts down. Each service runs its callbacks in reverse registration order. Unrelated branches can drain in either order. The core rejects circular initialization on the synchronous factory stack. An independent instance can use an already-initialized shared instance of the same definition.

Vue Effect Scope ownership and the Nuxt SSR App lifecycle belong to the future App adapter.

## Errors, rollback, and shutdown

- A factory failure throws the original error and rolls back that attempt and its owned resources. Failed descendants start their own rollback promptly. A failed shared attempt can retry after asynchronous rollback of its failed descendants has also settled. A shared lookup reports that rollback is pending in the meantime. Shared dependencies that initialized successfully remain container-owned.
- Shutdown starts synchronously, blocks new resolution and publication, and returns one completion promise for concurrent callers. It awaits pending rollback and then drains the live instance graph. Cleanup failures are collected in an `AggregateError` without interrupting other cleanup.
- Cleanup must never return or await shutdown of the same container, directly or indirectly. The core detects reentry during synchronous callback execution and thenable inspection. After a callback suspends, its shutdown call is indistinguishable from an external concurrent call and returns the same in-progress promise. Awaiting that promise from cleanup deadlocks. The rule also applies to cross-container cleanup that would form a shutdown cycle.

Nitro reports rollback cleanup failures as they occur through its `error` hook with the `up-nuxt/services` and `rollback` tags. The diagnostic includes the service ID. Raw initialization errors, cleanup errors and service values stay out of these diagnostics. A missing or failing hook falls back to one sanitized message on stderr. Successfully reported failures are released and omitted from shutdown aggregation. If both delivery paths fail, the core retains the failure for shutdown. Framework-independent containers without a reporter keep their previous behavior and surface rollback cleanup failures in the shutdown aggregate.

Nitro owns shutdown. Its `close` hook blocks new resolution and awaits asynchronous cleanup, including pending rollback. A Node production server invokes this hook during graceful SIGTERM shutdown. Forced termination or a host that skips or cuts short the hook can interrupt cleanup.

## Synchronous factory and type limits

Factory composition APIs and cleanup registration require the current synchronous factory invocation. Promise continuations, queued microtasks, thenable inspection and cleanup callbacks run outside that context. Invalid context, missing definitions and prohibited reentry throw synchronously.

Factories must return synchronous values. The core rejects callable `then` members, including when a result type was erased to `unknown`. A result with a non-callable `then` member keeps its original identity.

Wrap unconstrained generic factories in a concrete synchronous factory to preserve useful parameter and result types. TypeScript's `Parameters` and `ReturnType` use the last visible overload rather than preserving overload relationships.

## Development

Use Node.js 24.15+ within the Node 24 line, or Node 26, with pnpm.

```sh
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm test:types
pnpm build
pnpm test:package
pnpm test:nuxt
pnpm typecheck:playground
pnpm build:playground
pnpm dev
```

The playground demonstrates shared state with `GET /api/counter` and `POST /api/counter`, and owned processors with `GET /api/processing`. Restart the development server after structural changes to the service registry. Live replacement of initialized service instances and request scopes are deferred. The core has no dependency on the other `@up-nuxt` modules.
