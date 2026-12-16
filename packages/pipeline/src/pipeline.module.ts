import { DynamicModule, Global, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { PipelineBootstrap } from './pipeline-bootstrap';
import { PipelineBullMqTransport } from './pipeline-bullmq.transport';
import { PipelineCompositeScheduler } from './pipeline-composite.scheduler';
import { PipelineContextStorage } from './pipeline-context.storage';
import { PipelineDefinitionValidator } from './pipeline-definition.validator';
import { PipelineDynamicDispatcher } from './pipeline-dynamic.dispatcher';
import { PipelineExecutionStore } from './pipeline-execution.store';
import { PipelineInvocationService } from './pipeline-invocation.service';
import { PipelineJobLifecycle } from './pipeline-job.lifecycle';
import { PipelineJobProcessor } from './pipeline-job.processor';
import { PipelineNodeExecutor } from './pipeline-node.executor';
import { PipelineNodeScheduler } from './pipeline-node.scheduler';
import { PipelineNamespace } from './pipeline-namespace';
import {
  PIPELINE_OPTIONS,
  type PipelineModuleAsyncOptions,
  type PipelineOptions,
} from './pipeline-options';
import { PipelineProviderExplorer } from './pipeline-provider.explorer';
import { PipelineRegistry } from './pipeline-registry';
import { PipelineRunContextStore } from './pipeline-run-context.store';
import { PipelineRunService } from './pipeline-run.service';
import { PipelineScopeCoordinator } from './pipeline-scope.coordinator';
import { PipelineStateRedis } from './pipeline-state-redis';
import { PipelineWorkerRegistrar } from './pipeline-worker.registrar';

@Global()
@Module({
  imports: [DiscoveryModule],
  providers: [
    PipelineBootstrap,
    PipelineBullMqTransport,
    PipelineCompositeScheduler,
    PipelineContextStorage,
    PipelineDefinitionValidator,
    PipelineDynamicDispatcher,
    PipelineExecutionStore,
    PipelineInvocationService,
    PipelineJobLifecycle,
    PipelineJobProcessor,
    PipelineNamespace,
    PipelineNodeExecutor,
    PipelineNodeScheduler,
    PipelineProviderExplorer,
    PipelineRegistry,
    PipelineRunContextStore,
    PipelineRunService,
    PipelineScopeCoordinator,
    PipelineStateRedis,
    PipelineWorkerRegistrar,
  ],
  exports: [PipelineContextStorage],
})
export class PipelineModule {
  static forRoot(options: PipelineOptions): DynamicModule {
    return {
      module: PipelineModule,
      providers: [{ provide: PIPELINE_OPTIONS, useValue: options }],
    };
  }

  static forRootAsync(options: PipelineModuleAsyncOptions): DynamicModule {
    return {
      module: PipelineModule,
      imports: options.imports,
      providers: [
        {
          provide: PIPELINE_OPTIONS,
          inject: options.inject || [],
          useFactory: options.useFactory,
        },
      ],
    };
  }
}
