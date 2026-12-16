import { Injectable } from '@nestjs/common';
import apm from 'elastic-apm-node';
import { PipelineContextStorage } from './pipeline-context.storage';
import { PipelineJobLifecycle } from './pipeline-job.lifecycle';
import { PipelineJob } from './pipeline-job.types';
import { PipelineNodeExecutor } from './pipeline-node.executor';
import { PipelineDefinition, PipelineStepDefinition } from './pipeline.types';

@Injectable()
export class PipelineJobProcessor {
  constructor(
    private readonly contextStorage: PipelineContextStorage,
    private readonly nodeExecutor: PipelineNodeExecutor,
    private readonly jobLifecycle: PipelineJobLifecycle,
  ) {}

  async process(
    definition: PipelineDefinition,
    step: PipelineStepDefinition,
    job: PipelineJob,
  ): Promise<unknown> {
    const metadata = job.data.__pipeline;
    if (!(await this.jobLifecycle.start(job))) return undefined;

    const transaction = apm.startTransaction(
      `${definition.name}[${step.name}]`,
      'pipeline',
      metadata.traceparent ? { childOf: metadata.traceparent } : undefined,
    );

    let result: unknown;
    try {
      result = await this.contextStorage.run(
        {
          pipelineName: definition.name,
          runId: metadata.runId,
          invocationId: metadata.invocationId,
          scopeId: metadata.scopeId,
          nodeId: metadata.nodeId,
          stepName: step.name,
          stageMountId: metadata.stageMountId,
          traceparent: transaction?.traceparent || metadata.traceparent,
          emissionIndex: 0,
          settlement: metadata.settlement,
        },
        async () => await this.nodeExecutor.execute(definition, step, job),
      );
      if (transaction) transaction.outcome = 'success';
    } catch (error) {
      const normalizedError = error instanceof Error
        ? error
        : new Error(String(error));
      if (transaction) {
        transaction.outcome = 'failure';
        transaction.result = normalizedError.message;
      }
      const traceId = transaction?.ids['trace.id'];
      if (traceId) {
        await job.log(
          `PipelineJobProcessor trace.id:${traceId} error: ${normalizedError.message}`,
        );
      }
      apm.captureError(normalizedError);
      await this.jobLifecycle.handleExecutionFailure(job, normalizedError);
      throw normalizedError;
    } finally {
      transaction?.end();
    }

    await this.jobLifecycle.complete(job);
    return result;
  }
}
