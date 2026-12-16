import type { PipelineScopeSettlement } from './pipeline.types';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable } from '@nestjs/common';

export interface PipelineExecutionContext {
  settlement?: PipelineScopeSettlement;
  pipelineName: string;
  runId: string;
  invocationId: string;
  scopeId: string;
  nodeId: string;
  stepName: string;
  stageMountId?: string;
  traceparent?: string;
  emissionIndex: number;
}

@Injectable()
export class PipelineContextStorage {
  private readonly storage = new AsyncLocalStorage<PipelineExecutionContext>();

  run<T>(
    context: PipelineExecutionContext,
    callback: () => Promise<T>,
  ): Promise<T> {
    return this.storage.run(context, callback);
  }

  get(): PipelineExecutionContext {
    const context = this.storage.getStore();
    if (!context) {
      throw new Error('Pipeline dispatch must run inside a pipeline step');
    }
    return context;
  }

  nextEmissionIndex(): number {
    const context = this.get();
    const index = context.emissionIndex;
    context.emissionIndex += 1;
    return index;
  }
}
