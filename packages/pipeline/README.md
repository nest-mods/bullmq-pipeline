# @nest-mods/bullmq-pipeline

Define a workflow as a NestJS provider. BullMQ runs each step on its own queue,
and Redis tracks which branches are still active. No polling service is needed.

## Getting started

Add `@nest-mods/bullmq-pipeline` to a Node.js 24+ application with NestJS 11,
BullMQ 5, and ioredis 5. Register the module in your Nest `imports`:

```ts
import { Module } from '@nestjs/common';
import { PipelineModule } from '@nest-mods/bullmq-pipeline';

const connection = { host: '127.0.0.1', port: 6379 };

@Module({
  imports: [PipelineModule.forRoot({ connection, bullmq: { connection } })],
})
export class AppModule {}
```

[Run your first workflow](https://github.com/nest-mods/bullmq-pipeline/blob/main/packages/pipeline/docs/getting-started.md)
to register a provider, process a batch, and check its result.

## Guides

- [Design a workflow](https://github.com/nest-mods/bullmq-pipeline/blob/main/packages/pipeline/docs/execution.md):
  choose operators, wait for branches, and handle retries.
- [Inspect runs in Bull Board](https://github.com/nest-mods/bullmq-pipeline/tree/main/packages/dashboard).
- [Investigate a stalled run](https://github.com/nest-mods/bullmq-pipeline/blob/main/packages/pipeline/docs/recovery.md):
  check pending jobs before retrying. Undelivered input can remain in Redis
  without a TTL. Send reference IDs, not secrets or personal data.
- [Upgrade from 0.1.0](https://github.com/nest-mods/bullmq-pipeline/blob/main/packages/pipeline/docs/migration.md):
  pass Redis options instead of a live state client.

[MIT license](https://github.com/nest-mods/bullmq-pipeline/blob/main/packages/pipeline/LICENSE)
