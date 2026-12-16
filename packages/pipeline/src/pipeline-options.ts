import type { FactoryProvider, ModuleMetadata } from '@nestjs/common';
import type { QueueOptions } from 'bullmq';
import type { RedisOptions } from 'ioredis';

export const PIPELINE_OPTIONS = Symbol('pipeline:options');

export interface PipelineOptions {
  prefix?: string;
  /** Options for the module-owned state client, separate from BullMQ. */
  connection: RedisOptions;
  bullmq: QueueOptions;
}

export type PipelineModuleAsyncOptions =
  & Pick<ModuleMetadata, 'imports'>
  & Pick<FactoryProvider<PipelineOptions>, 'inject' | 'useFactory'>;
