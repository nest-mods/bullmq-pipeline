import { Injectable } from '@nestjs/common';
import {
  PipelineExecutionScope,
  PipelineExecutionStore,
} from './pipeline-execution.store';
import { PipelineNodeScheduler } from './pipeline-node.scheduler';
import { PipelineRegistry } from './pipeline-registry';

export interface PipelineInvocationCreation {
  runId: string;
  invocationId: string;
  pipelineName: string;
  input: unknown;
  parentScopeId?: string;
  parentNodeIds: string[];
  traceparent?: string;
  stageMountId?: string;
}

@Injectable()
export class PipelineInvocationService {
  constructor(
    private readonly registry: PipelineRegistry,
    private readonly executionStore: PipelineExecutionStore,
    private readonly scheduler: PipelineNodeScheduler,
  ) {}

  async create(input: PipelineInvocationCreation): Promise<void> {
    const definition = this.registry.get(input.pipelineName);
    const finalizeStep = definition.steps.at(-1)?.kind === 'FINALIZE'
      ? definition.steps.at(-1)
      : undefined;
    const firstStep = definition.steps[0];
    const firstExecutableStep = firstStep?.kind === 'FINALIZE'
      ? undefined
      : firstStep;
    const finalizeNodeId = finalizeStep
      ? this.scheduler.stableId(
        input.invocationId,
        finalizeStep.name,
        'finalize',
      )
      : undefined;

    await this.executionStore.createScope({
      id: input.invocationId,
      runId: input.runId,
      invocationId: input.invocationId,
      kind: 'INVOCATION',
      parentScopeId: input.parentScopeId,
      parentNodeIds: input.parentNodeIds,
      ownerNodeId: input.parentNodeIds[0],
      pipelineName: definition.name,
      initialInput: input.input,
      finalizeStepName: finalizeStep?.name,
      finalizeNodeId,
      traceparent: input.traceparent,
      stageMountId: input.stageMountId,
    });

    if (firstExecutableStep) {
      await this.scheduler.schedule({
        definition,
        step: firstExecutableStep,
        data: input.input,
        runId: input.runId,
        invocationId: input.invocationId,
        scopeId: input.invocationId,
        nodeId: this.scheduler.stableId(
          input.invocationId,
          firstExecutableStep.name,
          'root',
        ),
        parentNodeIds: input.parentNodeIds,
        outputIndex: 0,
        traceparent: input.traceparent,
        stageMountId: input.stageMountId,
      });
    }
    await this.executionStore.sealScope(input.runId, input.invocationId);
  }

  async dispatchFinalize(scope: PipelineExecutionScope): Promise<void> {
    if (
      !scope.pipelineName || !scope.finalizeStepName || !scope.finalizeNodeId
    ) {
      throw new Error(
        `Pipeline invocation "${scope.id}" has incomplete finalize metadata`,
      );
    }
    const definition = this.registry.get(scope.pipelineName);
    const step = definition.steps.find((candidate) =>
      candidate.name === scope.finalizeStepName
    );
    if (!step || step.kind !== 'FINALIZE') {
      throw new Error(
        `Pipeline finalize step "${scope.pipelineName}/${scope.finalizeStepName}" is not registered`,
      );
    }

    await this.scheduler.schedule({
      definition,
      step,
      data: scope.initialInput,
      runId: scope.runId,
      invocationId: scope.invocationId,
      scopeId: scope.id,
      nodeId: scope.finalizeNodeId,
      parentNodeIds: this.parents(scope),
      outputIndex: 0,
      traceparent: scope.traceparent,
      stageMountId: scope.stageMountId,
    });
  }

  private parents(scope: PipelineExecutionScope): string[] {
    if (scope.terminalNodeIds.length > 0) return scope.terminalNodeIds;
    return scope.ownerNodeId ? [scope.ownerNodeId] : [];
  }
}
