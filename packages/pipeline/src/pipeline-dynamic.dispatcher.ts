import { Injectable } from '@nestjs/common';
import { PipelineContextStorage } from './pipeline-context.storage';
import { PipelineNodeScheduler } from './pipeline-node.scheduler';
import { PipelineRegistry } from './pipeline-registry';

@Injectable()
export class PipelineDynamicDispatcher {
  constructor(
    private readonly registry: PipelineRegistry,
    private readonly contextStorage: PipelineContextStorage,
    private readonly scheduler: PipelineNodeScheduler,
  ) {}

  async dispatch<Output>(
    pipelineName: string,
    stepName: string,
    data: Output,
  ): Promise<void> {
    const current = this.contextStorage.get();
    if (current.pipelineName !== pipelineName) {
      throw new Error(
        `Cannot dispatch from pipeline "${current.pipelineName}" to "${pipelineName}"`,
      );
    }

    const definition = this.registry.get(pipelineName);
    const step = definition.steps.find((candidate) =>
      candidate.name === stepName
    );
    if (!step) {
      throw new Error(
        `Pipeline step "${pipelineName}/${stepName}" is not registered`,
      );
    }
    if (step.kind === 'FINALIZE') {
      throw new Error(
        `Pipeline finalize step "${pipelineName}/${stepName}" is managed by PipelineModule`,
      );
    }
    await this.scheduler.scheduleDynamic(definition, step, data);
  }
}
