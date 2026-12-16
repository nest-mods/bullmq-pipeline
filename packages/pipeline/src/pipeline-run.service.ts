import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import apm from 'elastic-apm-node';
import { PipelineExecutionStore } from './pipeline-execution.store';
import { PipelineInvocationService } from './pipeline-invocation.service';
import { PipelineNodeScheduler } from './pipeline-node.scheduler';
import { normalizePipelinePayload } from './pipeline-payload';
import { PipelineRegistry } from './pipeline-registry';
import { PipelineRunContextStore } from './pipeline-run-context.store';
import { PipelineScopeCoordinator } from './pipeline-scope.coordinator';
import { PipelineRunRef } from './pipeline.types';

@Injectable()
export class PipelineRunService {
  constructor(
    private readonly registry: PipelineRegistry,
    private readonly executionStore: PipelineExecutionStore,
    private readonly runContextStore: PipelineRunContextStore,
    private readonly invocationService: PipelineInvocationService,
    private readonly scopeCoordinator: PipelineScopeCoordinator,
    private readonly scheduler: PipelineNodeScheduler,
  ) {}

  async create<Input>(
    pipelineName: string,
    input: Input,
    businessKey?: string,
  ): Promise<PipelineRunRef> {
    const normalizedInput = normalizePipelinePayload(input, 'Pipeline input');
    this.registry.get(pipelineName);

    const runId = businessKey
      ? this.scheduler.stableId(pipelineName, businessKey, 'business-run')
      : randomUUID();
    const invocationId = this.scheduler.stableId(
      runId,
      pipelineName,
      'root-invocation',
    );
    const traceparent = apm.currentTraceparent || undefined;
    await this.executionStore.createRun(runId, pipelineName);
    await this.runContextStore.initialize(runId);
    await this.invocationService.create({
      runId,
      invocationId,
      pipelineName,
      input: normalizedInput,
      parentNodeIds: [],
      traceparent,
    });
    await this.scopeCoordinator.advance(runId, invocationId);
    return { id: runId };
  }
}
