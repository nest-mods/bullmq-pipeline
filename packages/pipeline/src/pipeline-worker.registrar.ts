import { Injectable } from '@nestjs/common';
import { PipelineBullMqTransport } from './pipeline-bullmq.transport';
import { PipelineJobLifecycle } from './pipeline-job.lifecycle';
import { PipelineJobProcessor } from './pipeline-job.processor';
import { PipelineDefinition } from './pipeline.types';

@Injectable()
export class PipelineWorkerRegistrar {
  constructor(
    private readonly transport: PipelineBullMqTransport,
    private readonly jobProcessor: PipelineJobProcessor,
    private readonly jobLifecycle: PipelineJobLifecycle,
  ) {}

  initialize(definitions: PipelineDefinition[]): void {
    for (const definition of definitions) {
      for (const step of definition.steps) {
        this.transport.registerWorker({
          pipelineName: definition.name,
          stepName: step.name,
          workerOptions: step.workerOptions,
          handleJob: async (job) =>
            await this.jobProcessor.process(definition, step, job),
          handleFailed: async (job, error) =>
            await this.jobLifecycle.handleWorkerFailure(job, error),
        });
      }
    }
  }
}
