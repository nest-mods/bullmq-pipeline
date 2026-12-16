import { Injectable } from '@nestjs/common';
import {
  PipelineExecutionScope,
  PipelineExecutionStore,
} from './pipeline-execution.store';
import { PipelineInvocationService } from './pipeline-invocation.service';
import { PipelineNodeScheduler } from './pipeline-node.scheduler';
import { PipelineRegistry } from './pipeline-registry';

@Injectable()
export class PipelineScopeCoordinator {
  constructor(
    private readonly executionStore: PipelineExecutionStore,
    private readonly invocationService: PipelineInvocationService,
    private readonly scheduler: PipelineNodeScheduler,
    private readonly registry: PipelineRegistry,
  ) {}

  async advance(runId: string, scopeId: string): Promise<void> {
    let scope = await this.executionStore.getScope(runId, scopeId);
    if (!scope) return;

    if (scope.status === 'ACTIVE' || scope.status === 'FINALIZING') {
      const next = scope.status === 'ACTIVE' && scope.finalizeStepName
        ? 'FINALIZE_SCHEDULING'
        : 'SETTLING';
      if (
        !(await this.executionStore.claimReadyScopeTransition(
          runId,
          scopeId,
          scope.status,
          next,
        ))
      ) return;
      // The last member can fail between the initial read and the ready claim.
      scope = await this.executionStore.getScope(runId, scopeId);
      if (scope?.status !== next) return;
    }

    if (scope.status === 'FINALIZE_SCHEDULING') {
      await this.invocationService.dispatchFinalize(scope);
      await this.executionStore.transitionScope(
        runId,
        scopeId,
        'FINALIZE_SCHEDULING',
        'FINALIZING',
      );
      // Finalize may have finished before add returned or another caller moved the scope.
      await this.advance(runId, scopeId);
      return;
    }

    if (scope.status === 'SETTLING') {
      if (scope.continuationStepName) await this.dispatchContinuation(scope);
      await this.executionStore.settleScope(
        runId,
        scopeId,
        !scope.continuationStepName,
      );
    }
    // A BullMQ retry starts at the completed node's own scope. Walk back through
    // already settled children if a parent Join or root completion was interrupted.
    if (scope.parentScopeId) {
      await this.advance(runId, scope.parentScopeId);
    } else {
      await this.executionStore.completeRun(
        runId,
        scope.failed ? 'FAILED' : 'COMPLETED',
      );
    }
  }

  private async dispatchContinuation(
    scope: PipelineExecutionScope,
  ): Promise<void> {
    if (
      !scope.parentScopeId ||
      !scope.continuationPipelineName ||
      !scope.continuationStepName ||
      !scope.continuationNodeId
    ) {
      throw new Error(
        `Pipeline scope "${scope.id}" has incomplete continuation metadata`,
      );
    }
    const definition = this.registry.get(scope.continuationPipelineName);
    const step = definition.steps.find((candidate) =>
      candidate.name === scope.continuationStepName
    );
    if (!step) {
      throw new Error(
        `Pipeline continuation "${scope.continuationPipelineName}/${scope.continuationStepName}" is not registered`,
      );
    }
    await this.scheduler.schedule({
      definition,
      step,
      data: scope.continuationInput,
      settlement: {
        status: scope.failed ? 'FAILED' : 'COMPLETED',
        completedAt: new Date().toISOString(),
      },
      runId: scope.runId,
      invocationId: scope.invocationId,
      scopeId: scope.parentScopeId,
      nodeId: scope.continuationNodeId,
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
