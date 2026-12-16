import { PipelineBuilder } from './pipeline-builder';
import { PipelineRunRef } from './pipeline.types';

interface PipelineHostRegistration<Input> {
  createRun(input: Input, businessKey?: string): Promise<PipelineRunRef>;
  dispatch<Output>(stepName: string, data: Output): Promise<void>;
}

export abstract class PipelineHost<Input> {
  private registration?: PipelineHostRegistration<Input>;

  abstract define(
    pipeline: PipelineBuilder<Input>,
  ): PipelineBuilder<Input, unknown, [], boolean>;

  async start(input: Input, businessKey?: string): Promise<PipelineRunRef> {
    return await this.getRegistration().createRun(input, businessKey);
  }

  protected async dispatch<Output>(
    stepName: string,
    data: Output,
  ): Promise<void> {
    await this.getRegistration().dispatch(stepName, data);
  }

  /** @internal Bound by PipelineBootstrap at application startup. */
  attach(registration: PipelineHostRegistration<Input>): void {
    this.registration = registration;
  }

  private getRegistration(): PipelineHostRegistration<Input> {
    if (!this.registration) {
      throw new Error(
        `${this.constructor.name} has not been registered by PipelineModule`,
      );
    }
    return this.registration;
  }
}
