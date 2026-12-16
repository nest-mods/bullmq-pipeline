import { Injectable } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import { PipelineBuilder } from './pipeline-builder';
import { getPipelineName } from './pipeline.decorator';
import { PipelineHost } from './pipeline-host';
import { PipelineDefinition } from './pipeline.types';

export interface PipelineProviderRegistration {
  host: PipelineHost<unknown>;
  definition: PipelineDefinition;
}

@Injectable()
export class PipelineProviderExplorer {
  constructor(private readonly discoveryService: DiscoveryService) {}

  explore(): PipelineProviderRegistration[] {
    const registrations: PipelineProviderRegistration[] = [];
    for (const wrapper of this.discoveryService.getProviders()) {
      const instance = wrapper.instance;
      if (!instance) continue;

      const pipelineName = getPipelineName(instance.constructor);
      if (!pipelineName) continue;
      if (!(instance instanceof PipelineHost)) {
        throw new Error(
          `@Pipeline() provider ${instance.constructor.name} must extend PipelineHost`,
        );
      }

      const builder = instance.define(new PipelineBuilder(pipelineName));
      if (!(builder instanceof PipelineBuilder)) {
        throw new Error(
          `Pipeline "${pipelineName}" define() must return its PipelineBuilder`,
        );
      }
      registrations.push({
        host: instance,
        definition: builder.toDefinition(),
      });
    }
    return registrations;
  }
}
