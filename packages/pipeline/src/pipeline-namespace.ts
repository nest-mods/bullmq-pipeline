import { Inject, Injectable } from '@nestjs/common';
import { PIPELINE_OPTIONS, type PipelineOptions } from './pipeline-options';
import type { PipelineNodeStatus } from './pipeline.types';

@Injectable()
export class PipelineNamespace {
  readonly prefix: string;

  constructor(@Inject(PIPELINE_OPTIONS) options: PipelineOptions) {
    if (options.connection.options.keyPrefix) {
      throw new Error(
        'Pipeline does not support ioredis keyPrefix; use PipelineOptions.prefix instead',
      );
    }
    this.prefix = options.prefix ?? 'pipeline';
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(this.prefix)) {
      throw new Error(
        'Pipeline prefix must start with a letter or number and contain only ' +
          'letters, numbers, dots, underscores, or hyphens',
      );
    }
  }

  queueName(pipelineName: string, stepName: string): string {
    return `${this.prefix}--${pipelineName}--${stepName}`;
  }

  runsKey(): string {
    return `${this.prefix}:runs`;
  }

  runExpirationsKey(): string {
    return `${this.prefix}:run-expirations`;
  }

  runKey(runId: string): string {
    return `${this.prefix}:run:${runId}`;
  }

  nodesKey(runId: string): string {
    return `${this.runKey(runId)}:nodes`;
  }

  nodeKey(runId: string, nodeId: string): string {
    return `${this.runKey(runId)}:node:${nodeId}`;
  }

  stagesKey(runId: string): string {
    return `${this.runKey(runId)}:stages`;
  }

  stageKey(runId: string, stageId: string): string {
    return `${this.runKey(runId)}:stage:${stageId}`;
  }

  stageKeyPrefix(runId: string): string {
    return `${this.runKey(runId)}:stage:`;
  }

  stageParentsKey(runId: string, stageId: string): string {
    return `${this.stageKey(runId, stageId)}:parents`;
  }

  stageCountsKey(runId: string, stageId: string): string {
    return `${this.stageKey(runId, stageId)}:counts`;
  }

  stageNodesKey(
    runId: string,
    stageId: string,
    status: PipelineNodeStatus,
  ): string {
    return `${this.stageKey(runId, stageId)}:nodes:${status}`;
  }

  scopesKey(runId: string): string {
    return `${this.runKey(runId)}:scopes`;
  }

  scopeKey(runId: string, scopeId: string): string {
    return `${this.runKey(runId)}:scope:${scopeId}`;
  }

  scopeKeyPrefix(runId: string): string {
    return `${this.runKey(runId)}:scope:`;
  }

  scopeMembersKey(runId: string, scopeId: string): string {
    return `${this.scopeKey(runId, scopeId)}:members`;
  }

  scopeFinishedKey(runId: string, scopeId: string): string {
    return `${this.scopeKey(runId, scopeId)}:finished`;
  }

  contextKey(runId: string): string {
    return `${this.runKey(runId)}:context`;
  }
}
