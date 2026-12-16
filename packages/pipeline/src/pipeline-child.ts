import { Type } from '@nestjs/common';
import { getPipelineName } from './pipeline.decorator';
import type { PipelineHost } from './pipeline-host';
import { PipelineChildDefinition } from './pipeline.types';

export type PipelineChildFactory<ParentInput> = <ChildInput>(
  name: string,
  pipeline: PipelineHost<ChildInput>,
  mapInput: (input: ParentInput) => ChildInput,
) => PipelineChildDefinition;

export function createPipelineChildFactory<ParentInput>(): PipelineChildFactory<
  ParentInput
> {
  return <ChildInput>(
    name: string,
    pipeline: PipelineHost<ChildInput>,
    mapInput: (input: ParentInput) => ChildInput,
  ): PipelineChildDefinition => {
    const pipelineName = getPipelineName(pipeline.constructor as Type<unknown>);
    if (!pipelineName) {
      throw new Error(
        `Pipeline parallel child "${name}" must reference an @Pipeline() provider`,
      );
    }
    return {
      name,
      pipelineName,
      mapInput: mapInput as (input: unknown) => unknown,
    };
  };
}
