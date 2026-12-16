import { Injectable } from '@nestjs/common';
import { PipelineExecutionStore } from './pipeline-execution.store';
import { PipelineJob } from './pipeline-job.types';
import { PipelineScopeCoordinator } from './pipeline-scope.coordinator';

@Injectable()
export class PipelineJobLifecycle {
  constructor(
    private readonly executionStore: PipelineExecutionStore,
    private readonly scopeCoordinator: PipelineScopeCoordinator,
  ) {}

  async start(job: PipelineJob): Promise<boolean> {
    const metadata = job.data.__pipeline;
    const started = await this.executionStore.markNodeRunning(
      metadata.runId,
      metadata.nodeId,
      this.attempt(job),
    );
    if (!started) {
      await this.scopeCoordinator.advance(metadata.runId, metadata.scopeId);
    }
    return started;
  }

  async complete(job: PipelineJob): Promise<void> {
    const metadata = job.data.__pipeline;
    const scopeId = await this.executionStore.completeNode(
      metadata.runId,
      metadata.nodeId,
    );
    await this.scopeCoordinator.advance(metadata.runId, scopeId);
  }

  async handleExecutionFailure(job: PipelineJob, error: Error): Promise<void> {
    const metadata = job.data.__pipeline;
    await this.executionStore.markNodeRetrying(
      metadata.runId,
      metadata.nodeId,
      this.attempt(job),
      error,
    );
  }

  async handleWorkerFailure(job: PipelineJob, error: Error): Promise<void> {
    if ((await job.getState()) !== 'failed') return;
    await this.fail(job, error);
  }

  private async fail(job: PipelineJob, error: Error): Promise<void> {
    const metadata = job.data.__pipeline;
    const scopeId = await this.executionStore.failNode(
      metadata.runId,
      metadata.nodeId,
      error,
    );
    await this.scopeCoordinator.advance(metadata.runId, scopeId);
  }

  private attempt(job: PipelineJob): number {
    return job.attemptsMade + 1;
  }
}
