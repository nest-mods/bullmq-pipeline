import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { PipelineDefinitionValidator } from './pipeline-definition.validator';
import { PipelineDynamicDispatcher } from './pipeline-dynamic.dispatcher';
import { PipelineProviderExplorer } from './pipeline-provider.explorer';
import { PipelineRegistry } from './pipeline-registry';
import { PipelineRunService } from './pipeline-run.service';
import { PipelineWorkerRegistrar } from './pipeline-worker.registrar';

@Injectable()
export class PipelineBootstrap implements OnApplicationBootstrap {
  constructor(
    private readonly providerExplorer: PipelineProviderExplorer,
    private readonly definitionValidator: PipelineDefinitionValidator,
    private readonly registry: PipelineRegistry,
    private readonly runService: PipelineRunService,
    private readonly dynamicDispatcher: PipelineDynamicDispatcher,
    private readonly workerRegistrar: PipelineWorkerRegistrar,
  ) {}

  onApplicationBootstrap(): void {
    const registrations = this.providerExplorer.explore();
    for (const { definition } of registrations) {
      this.registry.register(definition);
    }
    this.definitionValidator.validate(this.registry.list());

    for (const { host, definition } of registrations) {
      host.attach({
        createRun: async (input, businessKey) =>
          await this.runService.create(definition.name, input, businessKey),
        dispatch: async (stepName, data) =>
          await this.dynamicDispatcher.dispatch(
            definition.name,
            stepName,
            data,
          ),
      });
    }
    this.workerRegistrar.initialize(this.registry.list());
  }
}
