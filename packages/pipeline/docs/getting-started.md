# Run a catalog workflow

This example indexes two items concurrently, waits for both branches, then logs
the outcome of the batch. It runs inside your NestJS application.

## Prepare the application

Use Node.js 24+ and a disposable local Redis instance on `127.0.0.1:6379` for
this example. Add `@nest-mods/bullmq-pipeline` to your application. Check the
[peer dependencies](../package.json): NestJS 11 (`@nestjs/common` and
`@nestjs/core`), BullMQ 5, ioredis 5, `reflect-metadata`, and `rxjs`. Enable
`experimentalDecorators` and `emitDecoratorMetadata` in TypeScript.

Import from the package root. The npm package runs compiled JavaScript and ships
TypeScript sources and declaration maps for editor navigation.

## Register a workflow and its workers

```ts
import 'reflect-metadata';
import { Module } from '@nestjs/common';
import {
  Pipeline,
  PipelineBuilder,
  PipelineContextStorage,
  PipelineHost,
  PipelineModule,
} from '@nest-mods/bullmq-pipeline';

const connection = { host: '127.0.0.1', port: 6379 };

@Pipeline('catalog')
export class Catalog extends PipelineHost<number[]> {
  constructor(private readonly execution: PipelineContextStorage) {
    super();
  }

  define(flow: PipelineBuilder<number[]>) {
    return flow
      .fork('items', (ids) => ids)
      .tap('index', (id) => console.log('Index item', id), {
        workerOptions: { concurrency: 4 },
        jobOptions: () => ({
          attempts: 3,
          backoff: { type: 'fixed', delay: 1000 },
        }),
      })
      .join('items', (ids) => {
        console.log(ids.length, this.execution.get().settlement?.status);
      })
      .finalize('finish', () => console.log('Catalog settled'));
  }
}

@Module({
  imports: [PipelineModule.forRoot({
    prefix: 'catalog-service',
    connection,
    bullmq: { connection },
  })],
  providers: [Catalog],
})
export class AppModule {}
```

If your application already has a root module, add the registration to its
`imports` and `Catalog` to its `providers`. For injected settings, return the
same options from
`PipelineModule.forRootAsync({ imports, inject, useFactory })`.

## Start a batch and check the result

After application bootstrap, call
`await app.get(Catalog).start([1, 2], 'batch-42')`. The promise returns `{ id }`
when the run is submitted. Keep the workers running: this is a run reference,
not the final result.

On success, expect these logs. The first two lines can appear in either order:

```text
Index item 1
Index item 2
2 COMPLETED
Catalog settled
```

The finalizer also runs on failure. Check the run status rather than treating
`Catalog settled` as proof of success.

The optional business key gives the same pipeline a stable run ID. Use a new key
for a new batch, or omit it for a fresh ID. Reuse a key only for the same
logical input. Pass small JSON references, never secrets or personal data:
[undelivered input can persist](recovery.md#check-for-retained-input).

## Configure Redis and the dashboard

- `connection` supplies ioredis options for run state. `bullmq.connection`
  configures the queues. The two databases may differ. Point the
  [dashboard](../../dashboard/README.md) at the **state** database.
- Set the same Pipeline `prefix` in the dashboard. It defaults to `pipeline`.
  Start with a letter or digit and use only ASCII letters, digits, dots,
  underscores, and hyphens. Do not set ioredis `keyPrefix` on the state client.
- Queue names follow `<prefix>--<pipeline>--<step>`, for example
  `catalog-service--catalog--index`. Give independent sets of providers distinct
  prefixes. Replicas that share a prefix must load compatible definitions.

Call `app.close()` on shutdown and enable Nest shutdown hooks for signals.
Pipeline drains workers and closes queues before disconnecting its state client.
No application-owned state client is needed.

Next: [Design steps, branches, and retries](execution.md).
