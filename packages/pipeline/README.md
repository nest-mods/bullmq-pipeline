# @nest-mods/bullmq-pipeline

Define multi-step workflows as NestJS providers. Each step gets a BullMQ queue
and worker. Redis tracks runs, branches, step counts, and the input needed to
retry an interrupted delivery. No separate scheduler or polling service is
required.

The npm package includes the TypeScript sources under `src/` as reference
documentation. Declaration maps link the public types to their implementations
in editors that support Go to Definition. Import from
`@nest-mods/bullmq-pipeline`; the runtime entry point is compiled JavaScript,
not the source tree.

## Migrating from 0.1.0 to 0.1.1

**Breaking change:** `PipelineOptions.connection` now takes ioredis
`RedisOptions`, not a live client. Replace `connection: new Redis(options)` with
`connection: options` in `forRoot` or `forRootAsync`. Remove the client's
shutdown hook if it was only for Pipeline. Keep managing any separate Redis
clients used by your application. `bullmq.connection` is unchanged.

## Getting started

Use Node.js 24+, NestJS 11, BullMQ 5 and ioredis 5. Add
`@nest-mods/bullmq-pipeline` and its peers (`@nestjs/common`, `@nestjs/core`,
`bullmq`, `ioredis`, `reflect-metadata`, `rxjs`) to your application. Enable
`experimentalDecorators` and `emitDecoratorMetadata` in TypeScript.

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

After application bootstrap, call
`await app.get(Catalog).start([1, 2], 'batch-42')` to receive `{ id }`, not the
final result. The optional business key gives the same pipeline a stable run ID.
Reuse it only for the same logical batch. Call `app.close()` on shutdown; enable
Nest shutdown hooks for signals. Pipeline creates one state client shared by the
execution and run context stores. It drains workers, closes queues, then
disconnects that client.

`PipelineModule.forRootAsync({ imports, inject, useFactory })` accepts the same
options from a Nest factory. State and queue Redis connections may differ. Do
not use ioredis `keyPrefix` on the state client. The logical prefix defaults to
`pipeline`; queue names are `<prefix>--<pipeline>--<step>`. Use a distinct
prefix for each independent set of providers. All replicas sharing one prefix
must load compatible definitions. For observability, point the
[Bull Board extension](https://github.com/nest-mods/bullmq-pipeline/tree/main/packages/dashboard)
at the state Redis with the same prefix.

## Execution model

- Use stable lowercase step names. `map` transforms a message, `filter` gates
  it, `tap` forwards it unchanged, and `flatMap` emits one downstream message
  per element. `paginate` returns `{ data, next }` and stops at `next: null`.
  `this.dispatch(stepName, data)` targets a registered step during execution.
- `fork` materializes a finite iterable before scheduling branches. `join`
  receives the original fork input, not an array of outputs. `parallel`
  schedules named children. A waiting `pipe` continues after the child settles,
  including failure; `mode: 'background'` lets the parent continue while the
  root still tracks the child. Check the settlement status before success-only
  side effects. `finalize` must be safe on both success and failure.
- Messages must be plain JSON. Keep them small: send reference IDs, not
  credentials, personal data, or entire provider responses. The shared run
  context is a map, not a transactional database. Keep durable results in your
  application. The runtime uses `elastic-apm-node` for tracing when an agent is
  started by the host.
- BullMQ controls attempts and backoff. An unfinished producer may run again:
  keep output order deterministic and writes idempotent. Re-entering a pending
  node reuses the original Job ID and payload only if the job is missing. A lost
  receipt does not imply a missing job. A retry of a completed node resumes
  scope settlement without replaying the handler. No background process scans
  for abandoned runs.

## Manual recovery and data retention

1. Pause duplicate submissions. Correlate the run, scope, node, queue and job
   IDs in the error with BullMQ and the dashboard. Check queued, delayed, active
   and retrying jobs, including the producer. `FAILED` can precede settlement;
   check `completedAt`, `pendingNodes` and each scope's remaining members.
2. **Check for residual input.** The node hash
   `<prefix>:run:<runId>:node:<nodeId>` holds `pendingJob`, the full original
   job envelope, until the node starts. The node's 24-hour expiry is set **when
   the run completes**, not when the node is registered. If the node never
   starts and the run never settles, `pendingJob` can outlive its scope and
   remain without a TTL. Check field presence and key TTL without logging or
   copying the payload. Include any retained data in your authorized retention
   and cleanup review. Scope expiry is not settlement and does not authorize
   deleting records.
3. Confirm that in-flight writes have stopped and reconcile committed results.
   Where safe, retry the original producer with the same identity or resubmit a
   missing root with its original business key and input. If the state has
   expired, the key is unknown, or a terminal job conflicts with a pending node,
   stop and reconcile manually. Do not reset counters or release per-tenant
   locks based on TTL alone.
4. Verify all expected results and a terminal run with zero pending nodes. If
   there is no remaining retry or trigger, restarting a worker alone does not
   guarantee recovery. Retain redacted evidence and use the application's
   approved failure and cleanup procedure before allowing another batch.

## License

MIT
