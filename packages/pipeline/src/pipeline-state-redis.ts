import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import Redis from 'ioredis';
import { PIPELINE_OPTIONS, type PipelineOptions } from './pipeline-options';

@Injectable()
export class PipelineStateRedis implements OnApplicationShutdown {
  readonly client: Redis;

  constructor(@Inject(PIPELINE_OPTIONS) options: PipelineOptions) {
    const { connection } = options;
    if (
      !connection || typeof connection !== 'object' ||
      'disconnect' in connection
    ) {
      throw new TypeError(
        'Pipeline connection requires RedisOptions, not a Redis client',
      );
    }
    if (connection.keyPrefix) {
      throw new Error(
        'Pipeline does not support ioredis keyPrefix; use PipelineOptions.prefix instead',
      );
    }
    this.client = new Redis(connection);
  }

  onApplicationShutdown(): void {
    // Workers and queues finish using state during onModuleDestroy.
    this.client.disconnect();
  }
}
