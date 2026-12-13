# Contributing

Thanks for helping explore `defineState` as a possible small Nuxt primitive.

## Scope

Please keep proposals aligned with the project's intentionally narrow API. Features such
as persistence, reset APIs, actions/getters, arguments, user-supplied keys, ref unwrapping,
and Pinia integration are outside v0. Open an issue before making a change that expands the
public API or SSR guarantees.

## Setup

Follow the [workspace setup](../../CONTRIBUTING.md) and run these commands from the root.

```bash
pnpm install
pnpm build
pnpm format:check
pnpm dev:states
```

Before opening a pull request, run:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build:playgrounds
```

Before a release, also run the optional deterministic 200-request isolation stress test:

```bash
pnpm --filter @up-nuxt/states test:stress
```

The full test command includes real Chromium hydration coverage. Install its browser locally
with `pnpm exec playwright-core install chromium` if needed. Tests should distinguish
per-request safety from server-to-client hydration. New runtime behavior should include unit
coverage, while Nuxt integration behavior should use a fixture through `@nuxt/test-utils`.

DevTools work must remain development-only and read-only. Test the stable Nuxt DevTools version
declared by the repository; do not add nightly overrides. The inspector must not instantiate lazy
states or attach permanent deep watchers.

Please explain behavioral changes and update the README or roadmap where appropriate.
