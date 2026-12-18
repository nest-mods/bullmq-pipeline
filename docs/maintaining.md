# Maintain the workspace

These instructions are for contributors. To use the published library in an
application, follow the
[NestJS guide](../packages/pipeline/docs/getting-started.md).

## Set up and check a change

Use Deno 2.9.3 and Node.js 24. From the repository root, run:

```sh
deno install --frozen
deno task check
```

Deno reads the [workspace tasks](../deno.json) and package manifests, creates
`node_modules`, and records resolutions in the root `deno.lock`. The library's
[npm manifest](../packages/pipeline/package.json) also describes the published
package. Use Deno, not npm, pnpm, or Yarn, to install workspace dependencies.

`check` covers formatting, lint, the Node build, and type checks for the
dashboard and acceptance sources. To exercise real workers, follow the
[worker test guide](../packages/pipeline/test/README.md) with a disposable local
Redis. Never point tests at application data.

## Release the library

The [release workflow](../.github/workflows/publish.yml) uses an
[npm trusted publisher](https://docs.npmjs.com/trusted-publishers/) for
`nest-mods/bullmq-pipeline`, workflow `publish.yml`, with no environment. Grant
only `npm stage publish`. The workflow uses OIDC, not a long-lived token.

1. Update the library version in the npm manifest. Document any breaking changes
   in the [migration guide](../packages/pipeline/docs/migration.md). Run the
   checks and worker tests above.
2. Push the matching `vX.Y.Z` tag. The workflow runs
   [verification](../.github/workflows/ci.yml), checks the package name and
   version, stages the verified tarball with `npm stage publish --provenance`,
   and creates a draft GitHub release. Branch and pull request builds do not
   stage packages.
3. **A green workflow means staged, not public.** In npm's
   [Staged Packages](https://docs.npmjs.com/staged-publishing/), compare the
   package name, version, and checksum with the workflow artifact before
   approving with 2FA.
4. Verify the public version and checksum on npm before publishing the GitHub
   release draft.
