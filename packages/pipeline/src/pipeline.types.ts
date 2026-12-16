import type { JobsOptions, WorkerOptions } from 'bullmq';

export type Awaitable<T> = T | Promise<T>;

export type PipelinePage<Data, Next> = {
  data: Data;
  next: Next | null;
};

export type PipelineStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';

export type PipelineNodeStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'RETRYING'
  | 'COMPLETED'
  | 'FAILED';

export type PipelineStepKind =
  | 'PAGINATE'
  | 'MAP'
  | 'FLAT_MAP'
  | 'FILTER'
  | 'TAP'
  | 'FORK'
  | 'JOIN'
  | 'PARALLEL'
  | 'PIPELINE'
  | 'FINALIZE';

export type PipelinePipeMode = 'wait' | 'background';

export type PipelineJsonValue =
  | string
  | number
  | boolean
  | null
  | PipelineJsonValue[]
  | { [key: string]: PipelineJsonValue };

export type PipelineContextMap = Map<string, PipelineJsonValue>;

export type PipelineWorkerOptions = Pick<
  WorkerOptions,
  | 'name'
  | 'concurrency'
  | 'limiter'
  | 'metrics'
  | 'maximumRateLimitDelay'
  | 'maxStartedAttempts'
  | 'maxStalledCount'
  | 'stalledInterval'
  | 'skipStalledCheck'
  | 'skipLockRenewal'
  | 'drainDelay'
  | 'lockDuration'
  | 'lockRenewTime'
>;

export type PipelineJobOptions = Pick<
  JobsOptions,
  'attempts' | 'backoff' | 'priority'
>;

export type PipelineJobOptionsResolver<Input> = (
  input: Input,
) => PipelineJobOptions;

export interface PipelineStepConfig<Input = unknown> {
  workerOptions?: PipelineWorkerOptions;
  jobOptions?: PipelineJobOptionsResolver<Input>;
}

export interface PipelineForkJoinStepConfig<Input = unknown>
  extends PipelineStepConfig<Input> {
  stepName?: string;
}

export interface PipelinePipeStepConfig<Input = unknown>
  extends PipelineStepConfig<Input> {
  mode?: PipelinePipeMode;
}

export type PipelineHandler<Input, Output> = (
  input: Input,
  context: PipelineContextMap,
) => Awaitable<Output>;

export type PipelinePageHandler<Input, Data, Next> = (
  input: Input,
  next: Next | undefined,
  context: PipelineContextMap,
) => Awaitable<PipelinePage<Data, Next>>;

export interface PipelineRunRef {
  id: string;
}

export interface PipelineChildDefinition {
  name: string;
  pipelineName: string;
  mapInput: (input: unknown) => unknown;
}

export interface PipelineStepDefinition {
  workerOptions?: PipelineWorkerOptions;
  jobOptions?(input: unknown): PipelineJobOptions;
  name: string;
  kind: PipelineStepKind;
  forkName?: string;
  parallelChildren?: PipelineChildDefinition[];
  pipelineChild?: PipelineChildDefinition;
  pipelineMode?: PipelinePipeMode;
  handler(...args: unknown[]): Awaitable<unknown>;
}

export interface PipelineDefinition<Input = unknown> {
  name: string;
  steps: PipelineStepDefinition[];
  input?: Input;
}

/** Settled branches, excluding background children attached to the root. */
export interface PipelineScopeSettlement {
  status: 'COMPLETED' | 'FAILED';
  completedAt: string;
}
