# BullMQ Pipeline

Define workflows in NestJS, run steps on BullMQ workers, and inspect each run in
Bull Board. Redis tracks work across queues, including branches and retries.

## Use Pipeline

- [Run your first workflow](packages/pipeline/docs/getting-started.md) with
  [@nest-mods/bullmq-pipeline](https://www.npmjs.com/package/@nest-mods/bullmq-pipeline).
- [Choose steps and retry behavior](packages/pipeline/docs/execution.md) for
  pagination, parallel work, and child workflows.
- [Connect the dashboard](packages/dashboard/README.md) to inspect runs, stages,
  nodes, and BullMQ jobs.
- [Investigate a stalled run](packages/pipeline/docs/recovery.md) before
  retrying or releasing a lock.
- [Upgrade an existing application](packages/pipeline/docs/migration.md).

## Work on this repository

The [NestJS library](packages/pipeline/README.md) runs on Node.js. The
[dashboard extension](packages/dashboard/README.md) runs inside the Deno Bull
Board host. Deno manages both packages in this workspace.

[Set up the workspace](docs/maintaining.md) ·
[Run worker tests](packages/pipeline/test/README.md) ·
[Release the library](docs/maintaining.md#release-the-library) ·
[MIT license](LICENSE)
