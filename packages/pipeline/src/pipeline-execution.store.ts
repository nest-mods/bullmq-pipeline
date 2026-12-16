import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import {
  CLAIM_READY_SCOPE_TRANSITION_SCRIPT,
  CLEANUP_EXPIRED_RUNS_SCRIPT,
  COMPLETE_RUN_SCRIPT,
  CREATE_SCOPE_SCRIPT,
  FINISH_NODE_SCRIPT,
  MARK_NODE_RETRYING_SCRIPT,
  MARK_NODE_RUNNING_SCRIPT,
  REGISTER_NODE_SCRIPT,
  SEAL_SCOPE_SCRIPT,
  SETTLE_SCOPE_SCRIPT,
  TRANSITION_SCOPE_SCRIPT,
} from './pipeline-execution.scripts';
import type { PipelineJobAddition } from './pipeline-job.types';
import { PipelineNamespace } from './pipeline-namespace';
import { PIPELINE_OPTIONS, type PipelineOptions } from './pipeline-options';
import { normalizePipelinePayload } from './pipeline-payload';
import { PipelineNodeStatus, PipelineStatus } from './pipeline.types';

const PIPELINE_RETENTION_SECONDS = 24 * 60 * 60;
const BOOTSTRAP_MEMBER = '__bootstrap__';

export type PipelineExecutionScopeKind =
  | 'INVOCATION'
  | 'FORK_BRANCH'
  | 'FORK_BARRIER'
  | 'PARALLEL_BARRIER';

export type PipelineExecutionScopeStatus =
  | 'ACTIVE'
  | 'FINALIZE_SCHEDULING'
  | 'FINALIZING'
  | 'SETTLING'
  | 'SETTLED';

export interface PipelineScopeCreation {
  id: string;
  runId: string;
  invocationId: string;
  kind: PipelineExecutionScopeKind;
  parentScopeId?: string;
  ownerNodeId?: string;
  parentNodeIds?: string[];
  pipelineName?: string;
  initialInput?: unknown;
  finalizeStepName?: string;
  finalizeNodeId?: string;
  continuationPipelineName?: string;
  continuationStepName?: string;
  continuationNodeId?: string;
  continuationInput?: unknown;
  traceparent?: string;
  stageMountId?: string;
}

export interface PipelineNodeRegistration {
  id: string;
  runId: string;
  invocationId: string;
  scopeId: string;
  pipelineName: string;
  stepName: string;
  stageId: string;
  parentNodeIds: string[];
  queueName: string;
  jobId: string;
  maxAttempts: number;
  order: number;
  forkName?: string;
}

export interface PipelineExecutionScope {
  id: string;
  runId: string;
  invocationId: string;
  kind: PipelineExecutionScopeKind;
  status: PipelineExecutionScopeStatus;
  failed: boolean;
  parentScopeId?: string;
  ownerNodeId?: string;
  pipelineName?: string;
  initialInput?: unknown;
  finalizeStepName?: string;
  finalizeNodeId?: string;
  continuationPipelineName?: string;
  continuationStepName?: string;
  continuationNodeId?: string;
  continuationInput?: unknown;
  traceparent?: string;
  stageMountId?: string;
  terminalNodeIds: string[];
}

export interface PipelineScopeSettlement {
  settled: boolean;
  parentScopeId?: string;
  rootInvocation: boolean;
}

@Injectable()
export class PipelineExecutionStore implements OnModuleInit {
  private readonly redis: Redis;

  constructor(
    @Inject(PIPELINE_OPTIONS) options: PipelineOptions,
    private readonly namespace: PipelineNamespace,
  ) {
    this.redis = options.connection;
  }

  async onModuleInit(): Promise<void> {
    await this.cleanupExpiredRuns();
  }

  async createRun(id: string, pipelineName: string): Promise<void> {
    await this.cleanupExpiredRuns();
    const now = Date.now();
    await this.redis.eval(
      `
      if redis.call('EXISTS', KEYS[1])==1 then return 0 end
      redis.call('HSET',KEYS[1],'id',ARGV[1],'pipelineName',ARGV[2],'status','PENDING','error','',
        'createdNodes',0,'completedNodes',0,'pendingNodes',0,'failedNodes',0,'createdAt',ARGV[3],'updatedAt',ARGV[3])
      redis.call('ZADD',KEYS[2],ARGV[3],ARGV[1])
      return 1
    `,
      2,
      this.namespace.runKey(id),
      this.namespace.runsKey(),
      id,
      pipelineName,
      now,
    );
  }

  async isNodePending(runId: string, nodeId: string) {
    return (await this.redis.hget(
      this.namespace.nodeKey(runId, nodeId),
      'status',
    )) === 'PENDING';
  }

  async pendingJob(
    runId: string,
    nodeId: string,
  ): Promise<PipelineJobAddition | undefined> {
    const [status, job] = await this.redis.hmget(
      this.namespace.nodeKey(runId, nodeId),
      'status',
      'pendingJob',
    );
    if (status !== 'PENDING') return;
    if (!job) {
      throw new Error(
        `Missing original Pipeline job runId=${runId} nodeId=${nodeId}`,
      );
    }
    return JSON.parse(job);
  }

  async recordDeliveryError(
    runId: string,
    nodeId: string,
    message: string,
  ): Promise<void> {
    await this.redis.eval(
      `if redis.call('HGET', KEYS[1], 'status') == 'PENDING' then
         redis.call('HSET', KEYS[1], 'error', ARGV[1], 'updatedAt', ARGV[2])
       end`,
      1,
      this.namespace.nodeKey(runId, nodeId),
      message,
      Date.now(),
    );
  }

  async createScope(input: PipelineScopeCreation): Promise<boolean> {
    const initialInput = input.initialInput === undefined
      ? undefined
      : normalizePipelinePayload(
        input.initialInput,
        `Pipeline invocation "${input.pipelineName}" input`,
      );
    const continuationInput = input.continuationInput === undefined
      ? undefined
      : normalizePipelinePayload(
        input.continuationInput,
        `Pipeline scope "${input.id}" continuation input`,
      );

    const now = Date.now();
    const parentScopeId = input.parentScopeId || '';
    const parentNodeIds = input.parentNodeIds || [];
    const created = await this.redis.eval(
      CREATE_SCOPE_SCRIPT,
      7,
      this.namespace.scopeKey(input.runId, input.id),
      this.namespace.scopeMembersKey(input.runId, input.id),
      this.namespace.scopeFinishedKey(input.runId, input.id),
      this.namespace.scopesKey(input.runId),
      this.namespace.scopeMembersKey(input.runId, parentScopeId),
      this.namespace.scopeKey(input.runId, parentScopeId),
      this.namespace.scopeFinishedKey(input.runId, parentScopeId),
      input.id,
      input.runId,
      input.invocationId,
      input.kind,
      parentScopeId,
      input.ownerNodeId || '',
      input.pipelineName || '',
      this.serialize(initialInput),
      input.finalizeStepName || '',
      input.finalizeNodeId || '',
      input.continuationPipelineName || '',
      input.continuationStepName || '',
      input.continuationNodeId || '',
      this.serialize(continuationInput),
      input.traceparent || '',
      input.stageMountId || '',
      now,
      BOOTSTRAP_MEMBER,
      PIPELINE_RETENTION_SECONDS,
      ...parentNodeIds,
    );
    return Number(created) === 1;
  }

  async sealScope(runId: string, scopeId: string): Promise<void> {
    await this.redis.eval(
      SEAL_SCOPE_SCRIPT,
      3,
      this.namespace.scopeKey(runId, scopeId),
      this.namespace.scopeMembersKey(runId, scopeId),
      this.namespace.scopeFinishedKey(runId, scopeId),
      Date.now(),
      BOOTSTRAP_MEMBER,
      PIPELINE_RETENTION_SECONDS,
    );
  }

  async registerNode(
    input: PipelineNodeRegistration,
    job: PipelineJobAddition,
  ): Promise<boolean> {
    const now = Date.now();
    const parentStageIds = await this.parentStageIds(
      input.runId,
      input.parentNodeIds,
      input.stageId,
    );
    const created = await this.redis.eval(
      REGISTER_NODE_SCRIPT,
      12,
      this.namespace.nodeKey(input.runId, input.id),
      this.namespace.nodesKey(input.runId),
      this.namespace.runKey(input.runId),
      this.namespace.runsKey(),
      this.namespace.scopeKey(input.runId, input.scopeId),
      this.namespace.scopeMembersKey(input.runId, input.scopeId),
      this.namespace.scopeFinishedKey(input.runId, input.scopeId),
      this.namespace.stagesKey(input.runId),
      this.namespace.stageKey(input.runId, input.stageId),
      this.namespace.stageParentsKey(input.runId, input.stageId),
      this.namespace.stageCountsKey(input.runId, input.stageId),
      this.namespace.stageNodesKey(input.runId, input.stageId, 'PENDING'),
      input.id,
      input.runId,
      input.invocationId,
      input.scopeId,
      input.pipelineName,
      input.stepName,
      input.stageId,
      JSON.stringify(input.parentNodeIds),
      input.queueName,
      input.jobId,
      input.maxAttempts,
      now,
      input.order,
      input.forkName || '',
      input.parentNodeIds.length,
      parentStageIds.length,
      PIPELINE_RETENTION_SECONDS,
      ...input.parentNodeIds,
      ...parentStageIds,
      JSON.stringify(job),
    );
    if (Number(created) === -1) {
      throw new Error(`Pipeline scope "${input.scopeId}" is not registered`);
    }
    return Number(created) === 1;
  }

  async markNodeRunning(
    runId: string,
    nodeId: string,
    attempt: number,
  ): Promise<boolean> {
    const now = Date.now();
    const started = await this.redis.eval(
      MARK_NODE_RUNNING_SCRIPT,
      3,
      this.namespace.nodeKey(runId, nodeId),
      this.namespace.runKey(runId),
      this.namespace.runsKey(),
      attempt,
      now,
      runId,
      nodeId,
      this.namespace.stageKeyPrefix(runId),
    );
    return Number(started) === 1;
  }

  async markNodeRetrying(
    runId: string,
    nodeId: string,
    attempt: number,
    error: Error,
  ): Promise<void> {
    const now = Date.now();
    await this.redis.eval(
      MARK_NODE_RETRYING_SCRIPT,
      3,
      this.namespace.nodeKey(runId, nodeId),
      this.namespace.runKey(runId),
      this.namespace.runsKey(),
      attempt,
      error.message,
      now,
      runId,
      nodeId,
      this.namespace.stageKeyPrefix(runId),
    );
  }

  async updateNodeProgress(
    runId: string,
    nodeId: string,
    progress: Record<string, unknown>,
  ): Promise<void> {
    const now = Date.now();
    await this.redis
      .multi()
      .hset(this.namespace.nodeKey(runId, nodeId), {
        progress: JSON.stringify(progress),
        updatedAt: now,
      })
      .hset(this.namespace.runKey(runId), { updatedAt: now })
      .zadd(this.namespace.runsKey(), now, runId)
      .exec();
  }

  async completeNode(runId: string, nodeId: string): Promise<string> {
    return await this.finishNode(runId, nodeId, 'COMPLETED');
  }

  async failNode(runId: string, nodeId: string, error: Error): Promise<string> {
    return await this.finishNode(runId, nodeId, 'FAILED', error.message);
  }

  async getScope(
    runId: string,
    scopeId: string,
  ): Promise<PipelineExecutionScope | undefined> {
    const [scope, terminalNodeIds] = await Promise.all([
      this.redis.hgetall(this.namespace.scopeKey(runId, scopeId)),
      this.redis.smembers(this.namespace.scopeFinishedKey(runId, scopeId)),
    ]);
    if (!scope.id) return undefined;

    return {
      id: scope.id,
      runId: scope.runId,
      invocationId: scope.invocationId,
      kind: scope.kind as PipelineExecutionScopeKind,
      status: scope.status as PipelineExecutionScopeStatus,
      failed: scope.failed === '1',
      parentScopeId: scope.parentScopeId || undefined,
      ownerNodeId: scope.ownerNodeId || undefined,
      pipelineName: scope.pipelineName || undefined,
      initialInput: this.deserialize(scope.initialInput),
      finalizeStepName: scope.finalizeStepName || undefined,
      finalizeNodeId: scope.finalizeNodeId || undefined,
      continuationPipelineName: scope.continuationPipelineName || undefined,
      continuationStepName: scope.continuationStepName || undefined,
      continuationNodeId: scope.continuationNodeId || undefined,
      continuationInput: this.deserialize(scope.continuationInput),
      traceparent: scope.traceparent || undefined,
      stageMountId: scope.stageMountId || undefined,
      terminalNodeIds,
    };
  }

  async getRootInvocationScope(
    runId: string,
    scopeId: string,
  ): Promise<PipelineExecutionScope> {
    let current = await this.getScope(runId, scopeId);
    while (current?.parentScopeId) {
      current = await this.getScope(runId, current.parentScopeId);
    }
    if (!current || current.kind !== 'INVOCATION') {
      throw new Error(`Pipeline run "${runId}" has no root invocation scope`);
    }
    return current;
  }

  async claimReadyScopeTransition(
    runId: string,
    scopeId: string,
    from: PipelineExecutionScopeStatus,
    to: PipelineExecutionScopeStatus,
  ): Promise<boolean> {
    const claimed = await this.redis.eval(
      CLAIM_READY_SCOPE_TRANSITION_SCRIPT,
      1,
      this.namespace.scopeKey(runId, scopeId),
      from,
      to,
      Date.now(),
      PIPELINE_RETENTION_SECONDS,
    );
    return Number(claimed) === 1;
  }

  async transitionScope(
    runId: string,
    scopeId: string,
    from: PipelineExecutionScopeStatus,
    to: PipelineExecutionScopeStatus,
  ): Promise<boolean> {
    const transitioned = await this.redis.eval(
      TRANSITION_SCOPE_SCRIPT,
      1,
      this.namespace.scopeKey(runId, scopeId),
      from,
      to,
      Date.now(),
      PIPELINE_RETENTION_SECONDS,
    );
    return Number(transitioned) === 1;
  }

  async settleScope(
    runId: string,
    scopeId: string,
    propagateTerminals: boolean,
  ): Promise<PipelineScopeSettlement> {
    const parentScopeId = await this.parentScopeId(runId, scopeId);
    const result = (await this.redis.eval(
      SETTLE_SCOPE_SCRIPT,
      6,
      this.namespace.scopeKey(runId, scopeId),
      this.namespace.scopeMembersKey(runId, scopeId),
      this.namespace.scopeFinishedKey(runId, scopeId),
      this.namespace.scopeKey(runId, parentScopeId),
      this.namespace.scopeMembersKey(runId, parentScopeId),
      this.namespace.scopeFinishedKey(runId, parentScopeId),
      Date.now(),
      propagateTerminals ? '1' : '0',
      scopeId,
      PIPELINE_RETENTION_SECONDS,
    )) as [number | string, string, PipelineExecutionScopeKind];

    return {
      settled: Number(result[0]) === 1,
      parentScopeId: result[1] || undefined,
      rootInvocation: result[2] === 'INVOCATION' && !result[1],
    };
  }

  async completeRun(
    runId: string,
    status: Extract<PipelineStatus, 'COMPLETED' | 'FAILED'>,
  ): Promise<void> {
    const now = Date.now();
    const expiresAt = now + PIPELINE_RETENTION_SECONDS * 1000;
    await this.redis.eval(
      COMPLETE_RUN_SCRIPT,
      7,
      this.namespace.runKey(runId),
      this.namespace.runsKey(),
      this.namespace.nodesKey(runId),
      this.namespace.scopesKey(runId),
      this.namespace.runExpirationsKey(),
      this.namespace.contextKey(runId),
      this.namespace.stagesKey(runId),
      now,
      runId,
      expiresAt,
      PIPELINE_RETENTION_SECONDS,
      status,
    );
    await this.cleanupExpiredRuns();
  }

  async cleanupExpiredRuns(): Promise<number> {
    const removed = await this.redis.eval(
      CLEANUP_EXPIRED_RUNS_SCRIPT,
      2,
      this.namespace.runsKey(),
      this.namespace.runExpirationsKey(),
      Date.now(),
    );
    return Number(removed);
  }

  private async finishNode(
    runId: string,
    nodeId: string,
    status: Extract<PipelineNodeStatus, 'COMPLETED' | 'FAILED'>,
    error = '',
  ): Promise<string> {
    const now = Date.now();
    const scopeId = await this.nodeScopeId(runId, nodeId);
    const finishedScopeId = await this.redis.eval(
      FINISH_NODE_SCRIPT,
      6,
      this.namespace.nodeKey(runId, nodeId),
      this.namespace.runKey(runId),
      this.namespace.runsKey(),
      this.namespace.scopeKey(runId, scopeId),
      this.namespace.scopeMembersKey(runId, scopeId),
      this.namespace.scopeFinishedKey(runId, scopeId),
      now,
      status,
      error,
      runId,
      nodeId,
      this.namespace.scopeKeyPrefix(runId),
      PIPELINE_RETENTION_SECONDS,
      this.namespace.stageKeyPrefix(runId),
    );
    return typeof finishedScopeId === 'string' ? finishedScopeId : scopeId;
  }

  private async nodeScopeId(runId: string, nodeId: string): Promise<string> {
    return (await this.redis.hget(
      this.namespace.nodeKey(runId, nodeId),
      'scopeId',
    )) as string;
  }

  private async parentScopeId(runId: string, scopeId: string): Promise<string> {
    return (await this.redis.hget(
      this.namespace.scopeKey(runId, scopeId),
      'parentScopeId',
    )) || '';
  }

  private async parentStageIds(
    runId: string,
    parentNodeIds: string[],
    stageId: string,
  ): Promise<string[]> {
    if (parentNodeIds.length === 0) return [];

    const pipeline = this.redis.pipeline();
    for (const parentNodeId of parentNodeIds) {
      pipeline.hget(this.namespace.nodeKey(runId, parentNodeId), 'stageId');
    }
    const results = await pipeline.exec();
    const parentStageIds = (results || []).flatMap(([, value]) =>
      typeof value === 'string' && value !== stageId ? [value] : []
    );
    return [...new Set(parentStageIds)];
  }

  private serialize(value: unknown): string {
    return value === undefined ? '' : JSON.stringify(value);
  }

  private deserialize(value: string | undefined): unknown {
    return value ? JSON.parse(value) : undefined;
  }
}
