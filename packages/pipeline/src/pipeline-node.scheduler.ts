import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import apm from 'elastic-apm-node';
import { PipelineBullMqTransport } from './pipeline-bullmq.transport';
import { PipelineContextStorage } from './pipeline-context.storage';
import { PipelineExecutionStore } from './pipeline-execution.store';
import {
  PipelineJobAddition,
  PipelineJobData,
  PipelineNodeDispatch,
} from './pipeline-job.types';
import { normalizePipelinePayload } from './pipeline-payload';
import { PipelineDefinition, PipelineStepDefinition } from './pipeline.types';

@Injectable()
export class PipelineNodeScheduler {
  constructor(
    private readonly transport: PipelineBullMqTransport,
    private readonly executionStore: PipelineExecutionStore,
    private readonly contextStorage: PipelineContextStorage,
  ) {}

  async schedule(input: PipelineNodeDispatch): Promise<void> {
    const data = normalizePipelinePayload(
      input.data,
      `Pipeline input for ${input.step.name}`,
    );
    const jobOptions = input.step.jobOptions?.(data) ?? {};
    this.validateJobOptions(input.step.name, jobOptions.attempts);
    const queueName = this.transport.getQueueName(
      input.definition.name,
      input.step.name,
    );
    const jobData: PipelineJobData = {
      data,
      __pipeline: {
        pipelineName: input.definition.name,
        runId: input.runId,
        invocationId: input.invocationId,
        scopeId: input.scopeId,
        nodeId: input.nodeId,
        stepName: input.step.name,
        parentNodeIds: input.parentNodeIds,
        settlement: input.settlement,
        stageMountId: input.stageMountId,
        traceparent: input.traceparent,
      },
    };
    const job: PipelineJobAddition = {
      pipelineName: input.definition.name,
      stepName: input.step.name,
      data: jobData,
      jobId: input.nodeId,
      options: jobOptions,
    };
    const registered = await this.executionStore.registerNode(
      {
        id: input.nodeId,
        runId: input.runId,
        invocationId: input.invocationId,
        scopeId: input.scopeId,
        pipelineName: input.definition.name,
        stepName: input.step.name,
        stageId: this.stageId(input),
        parentNodeIds: input.parentNodeIds,
        queueName,
        jobId: input.nodeId,
        maxAttempts: jobOptions.attempts ?? 1,
        order: Date.now() * 1000 + input.outputIndex,
        forkName: input.step.forkName,
      },
      job,
    );

    const { runId, scopeId, nodeId } = input;
    const original = registered
      ? job
      : await this.executionStore.pendingJob(runId, nodeId);
    if (!original) return;
    try {
      if (!registered && (await this.delivered(original))) return;
      try {
        await this.transport.add(original);
      } catch (error) {
        // A lost acknowledgement does not require replaying the producer.
        if (!(await this.delivered(original))) throw error;
      }
    } catch (cause) {
      const message =
        `Pipeline delivery failed runId=${runId} scopeId=${scopeId} nodeId=${nodeId} ` +
        `queue=${queueName} jobId=${original.jobId}: ${cause}`;
      await this.executionStore.recordDeliveryError(runId, nodeId, message);
      throw new Error(message, { cause });
    }
  }

  private async delivered(job: PipelineJobAddition): Promise<boolean> {
    const { runId, nodeId } = job.data.__pipeline;
    const existing = await this.transport.getQueue(
      job.pipelineName,
      job.stepName,
    ).getJob(job.jobId);
    const state = await existing?.getState();
    // BullMQ may have removed the job between the registration and this lookup.
    if (!(await this.executionStore.isNodePending(runId, nodeId))) return true;
    if (!state || state === 'unknown') return false;
    if (state === 'completed' || state === 'failed') {
      throw new Error(`Pending node conflicts with a ${state} job`);
    }
    return true;
  }

  async scheduleNext(
    definition: PipelineDefinition,
    currentStep: PipelineStepDefinition,
    data: unknown,
    outputIndex: number,
  ): Promise<void> {
    const nextStep = this.nextExecutableStep(definition, currentStep);
    if (!nextStep) return;

    const current = this.contextStorage.get();
    await this.schedule({
      definition,
      step: nextStep,
      data,
      runId: current.runId,
      invocationId: current.invocationId,
      scopeId: current.scopeId,
      nodeId: this.stableId(
        current.nodeId,
        nextStep.name,
        `output-${outputIndex}`,
      ),
      parentNodeIds: [current.nodeId],
      outputIndex,
      traceparent: apm.currentTraceparent || current.traceparent,
      stageMountId: current.stageMountId,
    });
  }

  async scheduleDynamic(
    definition: PipelineDefinition,
    step: PipelineStepDefinition,
    data: unknown,
  ): Promise<void> {
    const current = this.contextStorage.get();
    const outputIndex = this.contextStorage.nextEmissionIndex();
    await this.schedule({
      definition,
      step,
      data,
      runId: current.runId,
      invocationId: current.invocationId,
      scopeId: current.scopeId,
      nodeId: this.stableId(
        current.nodeId,
        step.name,
        `dispatch-${outputIndex}`,
      ),
      parentNodeIds: [current.nodeId],
      outputIndex,
      traceparent: apm.currentTraceparent || current.traceparent,
      stageMountId: current.stageMountId,
    });
  }

  nextExecutableStep(
    definition: PipelineDefinition,
    currentStep: PipelineStepDefinition,
  ): PipelineStepDefinition | undefined {
    const currentIndex = definition.steps.findIndex((step) =>
      step.name === currentStep.name
    );
    const nextStep = definition.steps[currentIndex + 1];
    if (!nextStep || nextStep.kind === 'JOIN' || nextStep.kind === 'FINALIZE') {
      return undefined;
    }
    return nextStep;
  }

  stableId(parentId: string, name: string, suffix: string): string {
    return createHash('sha256').update(`${parentId}:${name}:${suffix}`).digest(
      'hex',
    ).slice(0, 32);
  }

  private stageId(input: PipelineNodeDispatch): string {
    if (!input.stageMountId) {
      return this.stableId(input.invocationId, input.step.name, 'stage');
    }
    return this.stableId(
      input.stageMountId,
      `${input.definition.name}:${input.step.name}`,
      'stage',
    );
  }

  private validateJobOptions(stepName: string, attempts?: number): void {
    if (
      attempts !== undefined && (!Number.isInteger(attempts) || attempts <= 0)
    ) {
      throw new Error(
        `Pipeline step "${stepName}" attempts must be a positive integer`,
      );
    }
  }
}
