import type { PipelineScopeSettlement } from './pipeline.types';
import { Job } from 'bullmq';
import {
  PipelineDefinition,
  PipelineJobOptions,
  PipelineStepDefinition,
} from './pipeline.types';

export interface PipelineCheckpoint {
  next?: unknown;
  pageIndex: number;
  emittedCount: number;
  done?: boolean;
}

export interface PipelineJobMetadata {
  settlement?: PipelineScopeSettlement;
  pipelineName: string;
  runId: string;
  invocationId: string;
  scopeId: string;
  nodeId: string;
  stepName: string;
  parentNodeIds: string[];
  stageMountId?: string;
  traceparent?: string;
  checkpoint?: PipelineCheckpoint;
}

export interface PipelineJobData<Data = unknown> {
  data: Data;
  __pipeline: PipelineJobMetadata;
}

export type PipelineJob = Job<PipelineJobData>;

export interface PipelineJobAddition {
  pipelineName: string;
  stepName: string;
  data: PipelineJobData;
  jobId: string;
  options: PipelineJobOptions;
}

export interface PipelineNodeDispatch {
  settlement?: PipelineScopeSettlement;
  definition: PipelineDefinition;
  step: PipelineStepDefinition;
  data: unknown;
  runId: string;
  invocationId: string;
  scopeId: string;
  nodeId: string;
  parentNodeIds: string[];
  outputIndex: number;
  traceparent?: string;
  stageMountId?: string;
}
