import { Injectable } from '@nestjs/common';
import { PipelineExecutionStore } from './pipeline-execution.store';
import { PipelineInvocationService } from './pipeline-invocation.service';
import { PipelineJob } from './pipeline-job.types';
import { PipelineNodeScheduler } from './pipeline-node.scheduler';
import { normalizePipelinePayload } from './pipeline-payload';
import { PipelineScopeCoordinator } from './pipeline-scope.coordinator';
import { PipelineDefinition, PipelineStepDefinition } from './pipeline.types';

@Injectable()
export class PipelineCompositeScheduler {
  constructor(
    private readonly executionStore: PipelineExecutionStore,
    private readonly invocationService: PipelineInvocationService,
    private readonly nodeScheduler: PipelineNodeScheduler,
    private readonly scopeCoordinator: PipelineScopeCoordinator,
  ) {}

  async openFork(
    definition: PipelineDefinition,
    step: PipelineStepDefinition,
    job: PipelineJob,
    input: unknown,
    outputs: unknown[],
  ): Promise<void> {
    const forkName = step.forkName;
    if (!forkName) {
      throw new Error(`Pipeline fork step "${step.name}" has no fork name`);
    }
    const joinStep = definition.steps.find((candidate) =>
      candidate.kind === 'JOIN' && candidate.forkName === forkName
    );
    if (!joinStep) {
      throw new Error(`Pipeline fork "${forkName}" has no matching join step`);
    }

    const metadata = job.data.__pipeline;
    const barrierId = this.nodeScheduler.stableId(
      metadata.nodeId,
      forkName,
      'fork-barrier',
    );
    await this.executionStore.createScope({
      id: barrierId,
      runId: metadata.runId,
      invocationId: metadata.invocationId,
      kind: 'FORK_BARRIER',
      parentScopeId: metadata.scopeId,
      parentNodeIds: [metadata.nodeId],
      ownerNodeId: metadata.nodeId,
      continuationPipelineName: definition.name,
      continuationStepName: joinStep.name,
      continuationNodeId: this.nodeScheduler.stableId(
        metadata.nodeId,
        joinStep.name,
        'join',
      ),
      continuationInput: input,
      traceparent: metadata.traceparent,
      stageMountId: metadata.stageMountId,
    });

    const branchStep = this.nodeScheduler.nextExecutableStep(definition, step);
    for (const [outputIndex, output] of outputs.entries()) {
      const branchScopeId = this.nodeScheduler.stableId(
        barrierId,
        String(outputIndex),
        'fork-branch',
      );
      await this.executionStore.createScope({
        id: branchScopeId,
        runId: metadata.runId,
        invocationId: metadata.invocationId,
        kind: 'FORK_BRANCH',
        parentScopeId: barrierId,
        ownerNodeId: metadata.nodeId,
        stageMountId: metadata.stageMountId,
      });
      if (branchStep) {
        await this.nodeScheduler.schedule({
          definition,
          step: branchStep,
          data: output,
          runId: metadata.runId,
          invocationId: metadata.invocationId,
          scopeId: branchScopeId,
          nodeId: this.nodeScheduler.stableId(
            metadata.nodeId,
            branchStep.name,
            `fork-output-${outputIndex}`,
          ),
          parentNodeIds: [metadata.nodeId],
          outputIndex,
          traceparent: metadata.traceparent,
          stageMountId: metadata.stageMountId,
        });
      }
      await this.executionStore.sealScope(metadata.runId, branchScopeId);
      await this.scopeCoordinator.advance(metadata.runId, branchScopeId);
    }
    await this.executionStore.sealScope(metadata.runId, barrierId);
    await this.scopeCoordinator.advance(metadata.runId, barrierId);
  }

  async openParallel(
    definition: PipelineDefinition,
    step: PipelineStepDefinition,
    job: PipelineJob,
    input: unknown,
  ): Promise<void> {
    const children = step.parallelChildren;
    if (!children?.length) {
      throw new Error(
        `Pipeline parallel step "${definition.name}/${step.name}" has no children`,
      );
    }

    const preparedChildren = children.map((child) => {
      const childInput = normalizePipelinePayload(
        child.mapInput(input),
        `Pipeline child "${definition.name}/${step.name}/${child.name}" input`,
      );
      return { child, childInput };
    });
    const metadata = job.data.__pipeline;
    const continuationStep = this.nodeScheduler.nextExecutableStep(
      definition,
      step,
    );
    const barrierId = this.nodeScheduler.stableId(
      metadata.nodeId,
      step.name,
      'parallel-barrier',
    );
    await this.executionStore.createScope({
      id: barrierId,
      runId: metadata.runId,
      invocationId: metadata.invocationId,
      kind: 'PARALLEL_BARRIER',
      parentScopeId: metadata.scopeId,
      parentNodeIds: [metadata.nodeId],
      ownerNodeId: metadata.nodeId,
      continuationPipelineName: continuationStep ? definition.name : undefined,
      continuationStepName: continuationStep?.name,
      continuationNodeId: continuationStep
        ? this.nodeScheduler.stableId(
          metadata.nodeId,
          continuationStep.name,
          'parallel-continuation',
        )
        : undefined,
      continuationInput: continuationStep ? input : undefined,
      traceparent: metadata.traceparent,
      stageMountId: metadata.stageMountId,
    });

    for (const { child, childInput } of preparedChildren) {
      const childInvocationId = this.nodeScheduler.stableId(
        barrierId,
        child.name,
        'invocation',
      );
      await this.invocationService.create({
        runId: metadata.runId,
        invocationId: childInvocationId,
        pipelineName: child.pipelineName,
        input: childInput,
        parentScopeId: barrierId,
        parentNodeIds: [metadata.nodeId],
        traceparent: metadata.traceparent,
        stageMountId: metadata.stageMountId
          ? this.nodeScheduler.stableId(
            metadata.stageMountId,
            child.name,
            `pipeline-mount:${child.pipelineName}`,
          )
          : undefined,
      });
      await this.scopeCoordinator.advance(metadata.runId, childInvocationId);
    }
    await this.executionStore.sealScope(metadata.runId, barrierId);
    await this.scopeCoordinator.advance(metadata.runId, barrierId);
  }

  async openPipeline(
    definition: PipelineDefinition,
    step: PipelineStepDefinition,
    job: PipelineJob,
    input: unknown,
  ): Promise<void> {
    const child = step.pipelineChild;
    const mode = step.pipelineMode;
    if (!child || !mode) {
      throw new Error(
        `Pipeline pipe step "${definition.name}/${step.name}" is incomplete`,
      );
    }

    const childInput = normalizePipelinePayload(
      child.mapInput(input),
      `Pipeline child "${definition.name}/${step.name}" input`,
    );
    const metadata = job.data.__pipeline;
    const mountParentId = metadata.stageMountId ?? metadata.invocationId;
    const stageMountId = this.nodeScheduler.stableId(
      mountParentId,
      step.name,
      `pipeline-mount:${child.pipelineName}`,
    );
    const childInvocationId = this.nodeScheduler.stableId(
      metadata.nodeId,
      child.name,
      'invocation',
    );

    if (mode === 'background') {
      const rootScope = await this.executionStore.getRootInvocationScope(
        metadata.runId,
        metadata.scopeId,
      );
      await this.invocationService.create({
        runId: metadata.runId,
        invocationId: childInvocationId,
        pipelineName: child.pipelineName,
        input: childInput,
        parentScopeId: rootScope.id,
        parentNodeIds: [metadata.nodeId],
        traceparent: metadata.traceparent,
        stageMountId,
      });
      await this.scopeCoordinator.advance(metadata.runId, childInvocationId);
      return;
    }

    const continuationStep = this.nodeScheduler.nextExecutableStep(
      definition,
      step,
    );
    const barrierId = this.nodeScheduler.stableId(
      metadata.nodeId,
      step.name,
      'pipeline-barrier',
    );
    await this.executionStore.createScope({
      id: barrierId,
      runId: metadata.runId,
      invocationId: metadata.invocationId,
      kind: 'PARALLEL_BARRIER',
      parentScopeId: metadata.scopeId,
      parentNodeIds: [metadata.nodeId],
      ownerNodeId: metadata.nodeId,
      continuationPipelineName: continuationStep ? definition.name : undefined,
      continuationStepName: continuationStep?.name,
      continuationNodeId: continuationStep
        ? this.nodeScheduler.stableId(
          metadata.nodeId,
          continuationStep.name,
          'pipeline-continuation',
        )
        : undefined,
      continuationInput: continuationStep ? input : undefined,
      traceparent: metadata.traceparent,
      stageMountId: metadata.stageMountId,
    });
    await this.invocationService.create({
      runId: metadata.runId,
      invocationId: childInvocationId,
      pipelineName: child.pipelineName,
      input: childInput,
      parentScopeId: barrierId,
      parentNodeIds: [metadata.nodeId],
      traceparent: metadata.traceparent,
      stageMountId,
    });
    await this.scopeCoordinator.advance(metadata.runId, childInvocationId);
    await this.executionStore.sealScope(metadata.runId, barrierId);
    await this.scopeCoordinator.advance(metadata.runId, barrierId);
  }
}
