import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { PipelineNamespace } from './pipeline-namespace';
import { PIPELINE_OPTIONS, type PipelineOptions } from './pipeline-options';
import { normalizePipelinePayload } from './pipeline-payload';
import { PipelineContextMap, PipelineJsonValue } from './pipeline.types';

const CONTEXT_RETENTION_SECONDS = 24 * 60 * 60;
const CONTEXT_MARKER = '__pipeline_context__';
const CONTEXT_FIELD_PREFIX = 'data:';

export interface PipelineRunContextSession {
  readonly context: PipelineContextMap;
  commit(): Promise<void>;
}

@Injectable()
export class PipelineRunContextStore {
  private readonly redis: Redis;

  constructor(
    @Inject(PIPELINE_OPTIONS) options: PipelineOptions,
    private readonly namespace: PipelineNamespace,
  ) {
    this.redis = options.connection;
  }

  async initialize(runId: string): Promise<void> {
    const key = this.namespace.contextKey(runId);
    await this.redis.multi().hset(key, CONTEXT_MARKER, '1').expire(
      key,
      CONTEXT_RETENTION_SECONDS,
    ).exec();
  }

  async open(runId: string): Promise<PipelineRunContextSession> {
    const key = this.namespace.contextKey(runId);
    const stored = await this.redis.hgetall(key);
    const snapshot = new Map<string, string>();
    const context: PipelineContextMap = new Map();

    for (const [field, serialized] of Object.entries(stored)) {
      if (!field.startsWith(CONTEXT_FIELD_PREFIX)) continue;
      const contextField = field.slice(CONTEXT_FIELD_PREFIX.length);
      snapshot.set(contextField, serialized);
      context.set(contextField, JSON.parse(serialized) as PipelineJsonValue);
    }
    await this.redis.expire(key, CONTEXT_RETENTION_SECONDS);

    return {
      context,
      commit: async () => await this.commit(runId, context, snapshot),
    };
  }

  private async commit(
    runId: string,
    context: PipelineContextMap,
    snapshot: Map<string, string>,
  ): Promise<void> {
    const key = this.namespace.contextKey(runId);
    const serialized = new Map<string, string>();
    for (const [field, value] of context) {
      const normalized = normalizePipelinePayload(
        value,
        `Pipeline context field "${field}"`,
      );
      serialized.set(field, JSON.stringify(normalized));
    }

    const transaction = this.redis.multi();
    for (const [field, value] of serialized) {
      if (snapshot.get(field) !== value) {
        transaction.hset(key, this.storageField(field), value);
      }
    }
    for (const field of snapshot.keys()) {
      if (!serialized.has(field)) {
        transaction.hdel(key, this.storageField(field));
      }
    }
    transaction.expire(key, CONTEXT_RETENTION_SECONDS);
    await transaction.exec();

    snapshot.clear();
    for (const [field, value] of serialized) snapshot.set(field, value);
  }

  private storageField(field: string): string {
    return `${CONTEXT_FIELD_PREFIX}${field}`;
  }
}
