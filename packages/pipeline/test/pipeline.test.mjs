import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import {
  definePipeline,
  Pipeline,
  PipelineContextStorage,
  PipelineHost,
  PipelineModule,
} from '@nest-mods/bullmq-pipeline';
import { PipelineBullMqTransport } from '../dist/pipeline-bullmq.transport.js';
import { PipelineExecutionStore } from '../dist/pipeline-execution.store.js';
import { PipelineRunContextStore } from '../dist/pipeline-run-context.store.js';
import { PipelineScopeCoordinator } from '../dist/pipeline-scope.coordinator.js';

const port = Number(process.env.PIPELINE_TEST_REDIS_PORT);
const integration = port ? test : test.skip;

test('rejects an unclosed fork and invalid worker concurrency', () => {
  assert.throws(
    () => definePipeline('batch').fork('items', () => []).toDefinition(),
    /unclosed fork/,
  );
  assert.throws(() =>
    definePipeline('batch').tap('load', () => {}, {
      workerOptions: { concurrency: 0 },
    }), /concurrency/);
});

// Exercise the built Node package, including Nest discovery and emitted metadata.
async function fixture(t, failItem = false) {
  const prefix = `test-${randomUUID()}`;
  const connection = { host: '127.0.0.1', port };
  const events = [];
  const retry = { jobOptions: () => ({ attempts: 2 }) };
  class Item extends PipelineHost {
    define(flow) {
      return flow.tap('load', (id) => {
        events.push(`load:${id}`);
        if (failItem && id === 1) throw new Error('item rejected');
      }, retry);
    }
  }
  Pipeline('item')(Item);
  class Batch extends PipelineHost {
    constructor(item, context) {
      super();
      this.item = item;
      this.context = context;
    }
    define(flow) {
      return flow.paginate('pages', async (items, cursor) => {
        if (!cursor) await this.dispatch('report', [99]);
        return cursor ? { data: [], next: null } : { data: items, next: 2 };
      }, retry)
        .fork('items', (items) => items, retry)
        .pipe('wait', this.item, (id) => id, retry)
        .tap('save', (id) => events.push(`save:${id}`), retry)
        .join(
          'items',
          (items) =>
            events.push(
              `join:${items}:${this.context.get().settlement.status}`,
            ),
          retry,
        )
        .tap('report', (items) => events.push(`report:${items}`), retry)
        .finalize('finish', () => events.push('finish'), retry);
    }
  }
  Pipeline('batch')(Batch);
  Reflect.defineMetadata(
    'design:paramtypes',
    [Item, PipelineContextStorage],
    Batch,
  );
  const app = await Test.createTestingModule({
    imports: [PipelineModule.forRootAsync({
      useFactory: () => ({
        prefix,
        connection,
        bullmq: { connection, prefix },
      }),
    })],
    providers: [Item, Batch],
  }).compile();
  const redis = new Redis(connection);
  const state = app.get(PipelineExecutionStore).redis;
  const transport = app.get(PipelineBullMqTransport);
  const closeState = state.disconnect.bind(state);
  const disconnect = t.mock.method(state, 'disconnect', () => {
    closeState();
    assert.equal(transport.workers.length, 0);
    assert.equal(transport.queues.size, 0);
  });
  t.after(async () => {
    try {
      await app.close();
      assert.equal(disconnect.mock.callCount(), 1);
      assert.equal(await redis.ping(), 'PONG');
      let cursor = '0';
      do {
        const [next, keys] = await redis.scan(
          cursor,
          'MATCH',
          `${prefix}:*`,
          'COUNT',
          200,
        );
        if (keys.length) await redis.unlink(...keys);
        cursor = next;
      } while (cursor !== '0');
    } finally {
      redis.disconnect();
    }
  });
  assert.notEqual(state, redis);
  assert.equal(state, app.get(PipelineRunContextStore).redis);
  await app.init();
  async function settled(id) {
    const key = `${prefix}:run:${id}`;
    const deadline = Date.now() + 8000;
    while (!await redis.hexists(key, 'completedAt')) {
      if (Date.now() >= deadline) assert.fail(`Run ${id} stalled: ${events}`);
      await delay(20);
    }
    const run = await redis.hgetall(key);
    assert.equal(run.status, failItem ? 'FAILED' : 'COMPLETED');
    assert.equal(run.createdNodes, '15');
    assert.equal(run.pendingNodes, '0');
    assert.equal(run.failedNodes, failItem ? '1' : '0');
    for (const scope of await redis.zrange(`${key}:scopes`, 0, -1)) {
      assert.deepEqual(
        await redis.hmget(`${key}:scope:${scope}`, 'status', 'pendingMembers'),
        ['SETTLED', '0'],
      );
    }
    assert.equal(events.at(-1), 'finish');
    assert.deepEqual(
      [...events].sort(),
      [
        'load:1',
        ...(failItem ? ['load:1'] : []),
        'load:2',
        // A waiting child's continuation runs after settlement, even on failure.
        'save:1',
        'save:2',
        'report:99',
        'report:',
        'report:1,2',
        'join::COMPLETED',
        `join:1,2:${run.status}`,
        'finish',
      ].sort(),
    );
    return run;
  }
  return {
    prefix,
    redis,
    batch: app.get(Batch),
    transport,
    store: app.get(PipelineExecutionStore),
    coordinator: app.get(PipelineScopeCoordinator),
    settled,
  };
}

for (const received of [false, true]) {
  for (
    const step of [
      'report',
      'items-fork',
      'wait',
      'load',
      'save',
      'items-join',
      'finish',
    ]
  ) {
    integration(
      `${step}: ${received ? 'lost receipt' : 'missing job'}`,
      async (t) => {
        const { batch, transport, settled } = await fixture(t);
        const add = transport.add.bind(transport);
        const attempts = [];
        t.mock.method(transport, 'add', async (job) => {
          const empty = Array.isArray(job.data.data) && !job.data.data.length;
          if (
            job.stepName === step && !empty &&
            (!attempts.length || attempts[0].jobId === job.jobId)
          ) {
            attempts.push(job);
            if (attempts.length === 1) {
              if (received) await add(job);
              throw new Error('connection interrupted');
            }
          }
          await add(job);
        });
        const { id } = await batch.start([1, 2]);
        await settled(id);
        assert.equal(attempts.length, received ? 1 : 2);
        if (!received) {
          assert.equal(
            JSON.stringify(attempts[0]),
            JSON.stringify(attempts[1]),
          );
        }
      },
    );
  }
}

integration(
  'retains pending input until execution, then never replays a finished root',
  async (t) => {
    const { prefix, redis, batch, transport, settled } = await fixture(t);
    let original;
    t.mock.method(transport, 'add', (job) => {
      original = job;
      throw new Error('offline');
    }, { times: 1 });
    await assert.rejects(batch.start([1, 2], 'same'), /offline/);
    const { runId, nodeId } = original.data.__pipeline;
    const key = `${prefix}:run:${runId}:node:${nodeId}`;
    assert.deepEqual(
      JSON.parse(await redis.hget(key, 'pendingJob')).data.data,
      [1, 2],
    );
    assert.equal(await redis.ttl(key), -1);
    assert.deepEqual(await batch.start([7], 'same'), { id: runId });
    const run = await settled(runId);
    assert.equal(await redis.hexists(key, 'pendingJob'), 0);
    assert.ok(await redis.ttl(key) > 0);
    const queue = transport.getQueue('batch', 'pages');
    await (await queue.getJob(nodeId)).remove();
    await batch.start([7], 'same');
    assert.equal(await queue.getJob(nodeId), undefined);
    assert.equal((await settled(runId)).completedAt, run.completedAt);
  },
);

integration(
  'waits for other branches after exhausting native retries',
  async (t) => {
    const { batch, settled } = await fixture(t, true);
    const { id } = await batch.start([1, 2]);
    assert.equal((await settled(id)).error, 'item rejected');
  },
);

integration('a paused root already in BullMQ is not added again', async (t) => {
  const { batch, transport, settled } = await fixture(t);
  const queue = transport.getQueue('batch', 'pages');
  await queue.pause();
  const add = t.mock.method(queue, 'add');
  const run = await batch.start([1, 2], 'paused');
  assert.deepEqual(await batch.start([7], 'paused'), run);
  assert.equal(add.mock.callCount(), 1);
  await queue.resume();
  await settled(run.id);
});

integration(
  'interruption after Join delivery resumes at settlement',
  async (t) => {
    const { batch, store, settled } = await fixture(t);
    const settle = store.settleScope.bind(store);
    let interrupted = false;
    t.mock.method(store, 'settleScope', async (run, id, ...rest) => {
      const scope = await store.getScope(run, id);
      if (
        !interrupted && scope.continuationStepName === 'items-join' &&
        scope.continuationInput.length
      ) {
        interrupted = true;
        throw new Error('interrupted before settlement');
      }
      return settle(run, id, ...rest);
    });
    const { id } = await batch.start([1, 2]);
    await settled(id);
    assert.ok(interrupted);
  },
);

integration(
  'concurrent finalize scheduling executes one finalizer',
  async (t) => {
    const { batch, transport, coordinator, settled } = await fixture(t);
    const add = transport.add.bind(transport);
    let raced = false;
    t.mock.method(transport, 'add', async (job) => {
      if (!raced && job.stepName === 'finish') {
        raced = true;
        const { runId, scopeId } = job.data.__pipeline;
        await Promise.all([add(job), coordinator.advance(runId, scopeId)]);
        return;
      }
      await add(job);
    });
    const { id } = await batch.start([1, 2]);
    await settled(id);
    assert.ok(raced);
  },
);

test('a failure recorded during the ready claim is not lost', async () => {
  let status = 'ACTIVE';
  let result;
  const coordinator = new PipelineScopeCoordinator({
    getScope: () => ({ status, failed: status === 'SETTLING' }),
    claimReadyScopeTransition: () => {
      status = 'SETTLING';
      return true;
    },
    settleScope: () => {},
    completeRun: (_, outcome) => {
      result = outcome;
    },
  });
  await coordinator.advance('run', 'root');
  assert.equal(result, 'FAILED');
});
