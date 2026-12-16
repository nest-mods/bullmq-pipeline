import type { FactoryProvider, ModuleMetadata } from '@nestjs/common';
import type { QueueOptions } from 'bullmq';
import type Redis from 'ioredis';

export const PIPELINE_OPTIONS = Symbol('pipeline:options');

export interface PipelineOptions {
  prefix?: string;
  connection: Redis;
  bullmq: QueueOptions;
}

export type PipelineModuleAsyncOptions =
  & Pick<ModuleMetadata, 'imports'>
  & Pick<FactoryProvider<PipelineOptions>, 'inject' | 'useFactory'>;
