# Contributing to Up Nuxt

Run commands from the repository root. Use Node 24.15+ within 24.x or Node 26, with pnpm 12.26.0. All five packages use the same lockfile.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright-core install chromium
pnpm build
pnpm check
```

On Linux add `--with-deps` to the browser install command if needed. The States and Services suites detect system Chrome on macOS and Chromium or Chrome on Linux. To choose another executable, set `UP_NUXT_BROWSER` to an executable name on PATH or an absolute path. `SERVICES_BROWSER` overrides this for Services. CI runs States with Playwright Chromium. Services launches Chrome directly and uses the Ubuntu runner’s system installation for sandbox support.

| Command                                                | Coverage                                                 |
| ------------------------------------------------------ | -------------------------------------------------------- |
| `pnpm lint`, `pnpm format:check`                       | Shared Oxlint and Oxfmt rules                            |
| `pnpm build`                                           | Kit, then individual modules, then the umbrella          |
| `pnpm typecheck`                                       | Package and consumer type contracts                      |
| `pnpm test`                                            | Unit, integration and browser suites                     |
| `pnpm test:nuxt`                                       | Services with Chromium, SSR, Nitro and HMR               |
| `pnpm test:package`                                    | Package exports and isolated consumers of local archives |
| `pnpm typecheck:playgrounds`, `pnpm build:playgrounds` | All four apps                                            |
| `pnpm --filter @up-nuxt/states test:stress`            | Optional request isolation stress test                   |

Use `pnpm --filter @up-nuxt/features test` for a single package after building its dependencies. Use `pnpm format` before committing. Keep generated output and local package archives out of Git.

## Releases

Each publishable package has an independent version. Add a changeset with `pnpm changeset` for every release-facing change. Select affected packages, choose a SemVer bump and describe the user impact. Include the umbrella when changing its pinned modules. Private apps and fixtures stay unpublished.

1. Dispatch **Release** from `main` with publishing disabled. Both supported Node versions run the full checks. Changesets opens or updates the version PR with changelogs and the lockfile. Allow GitHub Actions to create pull requests in the repository settings.
2. Review and merge the version PR. Check that internal dependencies resolve to the intended versions using the packed consumer tests.
3. Configure npm publishing rights for each package and the `NPM_TOKEN` Actions secret. Dispatch **Release** on `main` with publishing enabled to publish pending versions, push tags and create package releases on GitHub.

Ordinary pushes and pull requests run CI only. Imported tags use the historical `features@x.y.z` and `states@x.y.z` names. Changesets uses each package's full npm name for new tags.
