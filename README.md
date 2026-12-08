# @up-nuxt/services

A Composition API for application services in Nuxt. Services are ordinary TypeScript factories that compose other services and declare how to release their resources. The core is functional, framework-independent, and initialized on demand.

**Milestone 2 · 0.1.0 groundwork.** Nuxt discovers service declarations during setup and generates typed registries for the browser, Nuxt SSR and Nitro. The definition helpers can be auto-imported in App and Nitro code. Resolving services from application code will require the respective lifecycle adapter in a future milestone.

## API

The module entry is `@up-nuxt/services`. The current runtime functions are explicit imports from `@up-nuxt/services/runtime`.

| Function | Contract |
| --- | --- |
| `defineService(factory)` | Defines a service with a synchronous factory. TypeScript infers the full argument tuple and returned value. |
| `defineLazyService(loader)` | Defers loading. The loader returns a promise for a module whose default export is a regular service definition. |
| `useService(definition)` | Resolves a shared dependency from inside a service factory. The target factory must be callable without arguments. |
| `createService(definition, ...args)` | Constructs an independent child from inside a service factory. |
| `onServiceDispose(callback)` | Registers synchronous or asynchronous cleanup for the current service. |

```ts
import {
  createService,
  defineService,
  onServiceDispose,
  useService,
} from '@up-nuxt/services/runtime'

const settings = defineService(() => ({ volume: 0.5 }))

const player = defineService((volume: number) => {
  const timers = new Set<ReturnType<typeof setTimeout>>()

  onServiceDispose(() => {
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
  })

  return {
    play(after: number) {
      const timer = setTimeout(() => timers.delete(timer), after)
      timers.add(timer)
      return volume
    },
  }
})

export default defineService(() => {
  const { volume } = useService(settings)
  return { player: createService(player, volume) }
})
```

For example, `defineLazyService(() => import('./fingerprint-service'))` loads its implementation on first request. The loaded factory is synchronous and may return asynchronous methods. Both lazy resolution modes return promises. Concurrent calls share implementation loading across containers and shared initialization within each container. Independent creations still run the factory for every call.

The internal test and adapter entry uses `createServiceContainer(registry)` with typed `use(key)`, `create(key, ...args)`, and `dispose()` operations. The registry maps keys to definitions and supplies diagnostic names. Context-based calls inside factories take those same definition objects. Root calls to the internal `create` belong to the container. Application calls to `createService` require an active factory owner. The container API is internal.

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

The example works as a declaration today. The generated browser binding has the following types when supplied with a matching internal binding.

```ts
createAudioPlaybackService(path: string, volume?: number, ...tags: string[]): {
  path: string
  volume: number
  tags: string[]
}
```

Its shared accessor is typed as `never` because `path` is required. The same restriction applies to keyed shared resolution. Regular accessors have synchronous result types, and lazy accessors return promises. The five runtime exports from `@up-nuxt/services/runtime` are unchanged. Only `defineService` and `defineLazyService` are registered with Nuxt auto-imports in this milestone.

### Discovery and names

- Nuxt Kit resolves the App source and server directories for the project and its normal Nuxt layers. Each directory's optional `services/` subtree is scanned recursively. Identical physical roots in the same scope are scanned once. Layers have equal priority for service conflicts. The module uses Nuxt's layer directories and `serverDir`, with no extra scanning of arbitrary Nitro `scanDirs` or Features directories.
- Only lowercase `.ts` extensions are supported. JavaScript, `.mts`, `.cts`, declarations such as `.d.ts`, names with a `.test` or `.spec` segment, dotfiles, hidden directories, `node_modules`, `__tests__`, `__fixtures__`, and files excluded by Nuxt's ignore configuration are skipped. Discovery reads paths and metadata without evaluating service modules. Generated TypeScript checks that the default export is a service definition.
- Directory and filename segments must match `[a-z][a-z0-9]*(?:-[a-z0-9]+)*`. Digits are allowed after the leading letter. Repeated hyphens, underscores, uppercase, and additional dots are invalid. An optional App suffix `.client` or `.server` selects the environment and is removed from the ID. Nitro services use unsuffixed names. `index.ts` is literal: `storage/index.ts` becomes `storage.index`. There are no additional reserved stems beyond the naming grammar and generated-name collision rules.
- IDs join path segments with dots. Accessor names concatenate PascalCase words and use the `use…Service` and `create…Service` conventions. App and Nitro are separate naming spaces. Within each, duplicate IDs and names are errors, including `foo-bar.ts` versus `foo/bar.ts` and client-only versus SSR-only declarations with the same ID. The App has one naming space so it can generate unambiguous types for both builds.
- A configured source or server directory may resolve through an explicitly configured parent alias. The services directory itself and non-ignored symlinks below it are rejected. Repeated physical files, including hard links where the filesystem provides file identities, are rejected. Generated imports use escaped absolute paths with forward slashes. Spaces are supported. Paths with bundler query or fragment characters (`?` or `#`) and literal POSIX backslashes are rejected. Build output embeds resolved paths, so regenerate it after relocating the project.
- Restart the development server after adding, removing or renaming service files, including changes to their environment suffix, or after introducing or fixing a naming collision.

### Generated artifacts and integration

The internal artifacts under `buildDir/services/` include `browser.ts`, `ssr.ts` and `nitro.ts`. Each exports its static `registry`, generic container types, `accessorImports` metadata and a `bindAccessors(binding)` function. That function accepts a typed, explicit binding and does not create containers. App registry types are also available through the internal type-only module `#up-nuxt/services/app-types`. Nitro supplies a separate internal virtual module `#up-nuxt/services/nitro` with a server type declaration. These are build artifacts for the adapters and fixtures.

The module keeps each artifact's imports scoped to its environment and attaches no registry to an App or Nitro entry point. The integration fixture explicitly binds or imports each matching artifact and checks actual production bundles. The static import of a lazy declaration preserves the dynamic import of its implementation. Chunk placement ultimately depends on the bundler and deployment target.

Generated names are checked against known Nuxt App imports, including composables, utilities, presets and module registrations, and against configured and resolved Nitro imports, including server utilities. With either environment's auto-imports disabled, the module respects that setting. Generated accessors are metadata at this stage, so later adapters must still validate any additional names contributed at their own registration point. Explicit local symbols and imports outside Nuxt's import lists are outside this collision check.

A service definition that relies on generated accessor types from the registry currently being inferred can create a TypeScript inference cycle, even when it calls another service. An explicit type on the exported definition, for example `ReturnType<typeof defineService<() => MyService>>`, or an independently typed dependency breaks that cycle. A factory return annotation alone may be insufficient. Current service factories can use explicit imports and the existing in-factory composition interface. Nuxt can include the source of a typed Nitro route in the App project while inferring route response types. The internal Nitro virtual registry remains server-scoped, so use a server-internal entry point such as a plugin when consuming it directly during this milestone.

## Identity and ownership

- The definition object is the shared cache key within a container. Registry keys referencing the same definition are aliases. Diagnostics use the first registered key. Separate definition objects and separate containers initialize independently.
- Every successful independent creation has its own lifecycle record, even when two factories return the same object, function, or primitive. A service factory owns its independent children. The container owns shared instances and independent instances created through its explicit root interface.
- Cleanup runs for every consumer before its shared dependencies and owned children. A shared dependency lives until the whole container shuts down. Each service runs its callbacks in reverse registration order. Unrelated branches can drain in either order. The core rejects initialization cycles and any deferred dependency or ownership edge that would make this ordering impossible. An already-initialized shared instance can be read by a separate instance of the same definition when the resulting graph remains acyclic.

The future App Adapter must tie each independently created instance to its owning Vue Effect Scope. Ending a scope must cancel that instance's pending requests and dispose its owned subtree without draining shared dependencies or independent instances in other scopes. The existing per-instance ownership records and ownership-only traversal used for rollback provide the basis for selective disposal.

## Errors, rollback, and shutdown

- A factory failure reports the original error and rolls back that attempt and its owned resources. Failed descendants start their own rollback promptly. A failed shared attempt can retry after asynchronous rollback of its failed descendants has also settled. A regular shared lookup reports that rollback is pending in the meantime, and a lazy shared lookup waits. Shared dependencies that initialized successfully remain container-owned.
- Shutdown starts synchronously, blocks new resolution and publication, and returns one completion promise for concurrent callers. It awaits pending rollback and then drains the live instance graph. Cleanup failures are collected in an `AggregateError` without interrupting other cleanup.
- Cleanup must never return or await shutdown of the same container, directly or indirectly. The core detects reentry during synchronous callback execution and thenable inspection. After a callback suspends, its shutdown call is indistinguishable from an external concurrent call and returns the same in-progress promise. Awaiting that promise from cleanup deadlocks. The rule also applies to cross-container cleanup that would form a shutdown cycle.
- Shutdown promptly rejects pending lazy requests, including retries waiting for rollback. Shutdown itself still waits for rollback and cleanup. If a factory fails, its own pending lazy requests reject immediately even when the module load continues. A factory-scoped request can still be awaited and will report its rejection to that caller. Shared initialization already requested remains container-owned. The underlying module load can continue for other containers, and the loader itself is never cancelled.

Rollback throws the original factory error and retains cleanup errors until shutdown reports them through its `AggregateError`. Repeated failed cleanup in a long-lived container can accumulate errors and delay their visibility. Future Nuxt and Nitro adapters need an internal handoff that reports each rollback cleanup error when it occurs, with the service and original initialization error as context. Before changing shutdown aggregation, define how the adapter takes responsibility for handed-off errors so they remain visible and are reported once.

## Synchronous factory and type limits

Factory composition APIs and cleanup registration require the current synchronous factory invocation. Promise continuations, queued microtasks, thenable inspection and cleanup callbacks run outside that context. Invalid context, missing definitions and prohibited reentry can throw synchronously even when a lazy service would otherwise return a promise.

Factories must return synchronous values. The core rejects callable `then` members, including when a result type was erased to `unknown`. Ordinary synchronous results can have a non-callable `then` member.

Lazy results must have no `then` property of their own or on their prototype chain throughout delivery. This includes getter-backed and non-callable properties. The core checks for a visible property during initialization and again before returning the value to the Promise machinery. Initialization can read an existing `then` member to identify and observe an already-started rejected promise. The delivery check tests property presence without invoking the member. JavaScript promises perform their own lookup, so a proxy that hides the property from the runtime or a value that changes thenability during Promise resolution remains unsupported. A standard `Promise<T>` cannot guarantee unchanged delivery of arbitrary thenable objects.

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

The core uses explicit containers and synchronous factories. Nuxt App and Nitro runtime bindings, Vue Effect Scope ownership and request-scoped services are future work. The core has no dependency on the other `@up-nuxt` modules.
