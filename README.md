# BullMQ Pipeline

Deno workspace for a NestJS and BullMQ workflow orchestration library and its
Bull Board pipeline visualization extension.

## Repository layout

- [@nest-mods/bullmq-pipeline](packages/pipeline/README.md): Node.js 24 library
  for NestJS with typed steps, pagination, child workflows, Fork/Join and native
  BullMQ retries. See the package guide for setup and manual recovery.
- `packages/dashboard`: implemented Deno runtime extension loaded by Bull Board
  through `mod.ts`. It serves a paged Run list, folded Stage graph,
  status-filtered Node pages, and browser assets under `public/`.
- `packages/dashboard/test`: disposable Docker acceptance stack for the real
  Bull Board host integration.

The root `deno.json` owns workspace-wide tasks and registers both packages. Each
package owns its local Deno configuration, while the root `deno.lock` records
the workspace's resolved dependencies.

## Dependency management

Deno is the only dependency and task manager. `packages/pipeline/package.json`
remains the npm package manifest required by NestJS and Node consumers. Deno
reads the workspace manifests, creates `node_modules`, and locks resolved
dependencies in the root `deno.lock`.

Do not use npm, pnpm, or Yarn to install dependencies in this repository.

## Development

Requirements: Deno 2.9.3 and Node.js 24. Use an isolated local Redis for worker
tests.

```sh
deno install --frozen
deno task check
PIPELINE_TEST_REDIS_PORT=16379 deno task test:pipeline
```

`deno task check` verifies formatting, lint rules, the Node package build, the
dashboard extension, and its acceptance sources. See the
[test guide](packages/pipeline/test/README.md).

## Release

Update `packages/pipeline/package.json`, run the checks, and push the matching
`vX.Y.Z` tag. The `publish.yml` workflow tests the package, verifies the tag and
package name, stages the verified tarball with `npm stage publish --provenance`,
and creates a draft GitHub release. A green workflow means **staged**, not live.
Branch and pull request builds never stage packages.

Review the package, version and checksum in **Staged Packages** on npmjs.com.
Approve with 2FA and verify the public version before publishing the GitHub
release draft. See
[npm staged publishing](https://docs.npmjs.com/staged-publishing/).

Configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)
with owner `nest-mods`, repository `bullmq-pipeline`, workflow `publish.yml`,
and no environment. Only the `npm stage publish` permission is needed. No
long-lived npm token is used.

## License

MIT
