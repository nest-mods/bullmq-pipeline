import { Injectable } from '@nestjs/common';
import { PipelineCompositeScheduler } from './pipeline-composite.scheduler';
import { PipelineExecutionStore } from './pipeline-execution.store';
import { PipelineJob, PipelineJobData } from './pipeline-job.types';
import { PipelineNodeScheduler } from './pipeline-node.scheduler';
import { normalizePipelinePayload } from './pipeline-payload';
import {
  PipelineRunContextSession,
  PipelineRunContextStore,
} from './pipeline-run-context.store';
import {
  PipelineDefinition,
  PipelinePage,
  PipelineStepDefinition,
  PipelineStepKind,
} from './pipeline.types';

interface PipelineNodeExecution {
  definition: PipelineDefinition;
  step: PipelineStepDefinition;
  job: PipelineJob;
  emit(data: unknown, outputIndex: number): Promise<void>;
  updateProgress(progress: Record<string, unknown>): Promise<void>;
  openContext(): Promise<PipelineRunContextSession>;
  dispatchFork(input: unknown, outputs: unknown[]): Promise<void>;
  dispatchParallel(input: unknown): Promise<void>;
  dispatchPipeline(input: unknown): Promise<void>;
}

abstract class PipelineNodeHandler {
  abstract readonly kind: PipelineStepKind;
  abstract execute(execution: PipelineNodeExecution): Promise<unknown>;
}

class MapNodeHandler extends PipelineNodeHandler {
  readonly kind = 'MAP' as const;

  async execute(execution: PipelineNodeExecution): Promise<unknown> {
    const session = await execution.openContext();
    const output = await execution.step.handler(
      execution.job.data.data,
      session.context,
    );
    const normalizedOutput = normalizePipelinePayload(
      output,
      `Pipeline output from ${execution.definition.name}/${execution.step.name}`,
    );
    await session.commit();
    await execution.emit(normalizedOutput, 0);
    return normalizedOutput;
  }
}

class TapNodeHandler extends PipelineNodeHandler {
  readonly kind = 'TAP' as const;

  async execute(execution: PipelineNodeExecution): Promise<unknown> {
    const input = execution.job.data.data;
    const session = await execution.openContext();
    await execution.step.handler(input, session.context);
    await session.commit();
    await execution.emit(input, 0);
    return input;
  }
}

class FilterNodeHandler extends PipelineNodeHandler {
  readonly kind = 'FILTER' as const;

  async execute(execution: PipelineNodeExecution): Promise<unknown> {
    const input = execution.job.data.data;
    const session = await execution.openContext();
    const accepted = await execution.step.handler(input, session.context);
    if (typeof accepted !== 'boolean') {
      throw new Error(
        `Pipeline filter "${execution.definition.name}/${execution.step.name}" must return a boolean`,
      );
    }
    await session.commit();
    if (accepted) await execution.emit(input, 0);
    return accepted;
  }
}

class FlatMapNodeHandler extends PipelineNodeHandler {
  readonly kind = 'FLAT_MAP' as const;

  async execute(execution: PipelineNodeExecution): Promise<void> {
    const session = await execution.openContext();
    const output = await execution.step.handler(
      execution.job.data.data,
      session.context,
    );
    let outputIndex = 0;
    for await (
      const item of output as Iterable<unknown> | AsyncIterable<unknown>
    ) {
      const normalizedItem = normalizePipelinePayload(
        item,
        `Pipeline output from ${execution.definition.name}/${execution.step.name}`,
      );
      await session.commit();
      await execution.emit(normalizedItem, outputIndex++);
    }
    // The generator may update context after its last yield.
    await session.commit();
  }
}

class ForkNodeHandler extends PipelineNodeHandler {
  readonly kind = 'FORK' as const;

  async execute(execution: PipelineNodeExecution): Promise<void> {
    const input = execution.job.data.data;
    const session = await execution.openContext();
    const output = await execution.step.handler(input, session.context);
    const outputs: unknown[] = [];
    for await (
      const item of output as Iterable<unknown> | AsyncIterable<unknown>
    ) {
      const normalizedItem = normalizePipelinePayload(
        item,
        `Pipeline output from ${execution.definition.name}/${execution.step.name}`,
      );
      outputs.push(normalizedItem);
    }

    // Materialize the finite branch set before creating the barrier.
    await session.commit();
    await execution.dispatchFork(input, outputs);
  }
}

class ParallelNodeHandler extends PipelineNodeHandler {
  readonly kind = 'PARALLEL' as const;

  async execute(execution: PipelineNodeExecution): Promise<void> {
    const input = execution.job.data.data;
    await execution.dispatchParallel(input);
  }
}

class PipeNodeHandler extends PipelineNodeHandler {
  readonly kind = 'PIPELINE' as const;

  async execute(execution: PipelineNodeExecution): Promise<void> {
    const input = execution.job.data.data;
    await execution.dispatchPipeline(input);
    if (execution.step.pipelineMode === 'background') {
      await execution.emit(input, 0);
    }
  }
}

class JoinNodeHandler extends PipelineNodeHandler {
  readonly kind = 'JOIN' as const;

  async execute(execution: PipelineNodeExecution): Promise<unknown> {
    const input = execution.job.data.data;
    const session = await execution.openContext();
    await execution.step.handler(input, session.context);
    await session.commit();
    await execution.emit(input, 0);
    return input;
  }
}

class FinalizeNodeHandler extends PipelineNodeHandler {
  readonly kind = 'FINALIZE' as const;

  async execute(execution: PipelineNodeExecution): Promise<void> {
    const session = await execution.openContext();
    await execution.step.handler(execution.job.data.data, session.context);
    await session.commit();
  }
}

class PaginateNodeHandler extends PipelineNodeHandler {
  readonly kind = 'PAGINATE' as const;

  async execute(execution: PipelineNodeExecution): Promise<void> {
    let checkpoint = execution.job.data.__pipeline.checkpoint || {
      pageIndex: 0,
      emittedCount: 0,
    };
    if (checkpoint.done) return;

    while (true) {
      const session = await execution.openContext();
      const page = normalizePipelinePayload(
        await execution.step.handler(
          execution.job.data.data,
          checkpoint.next,
          session.context,
        ),
        `Pipeline page from ${execution.step.name}`,
      );
      if (!isPipelinePage(page)) {
        throw new Error(
          `Pipeline paginate step "${execution.step.name}" must return data and next`,
        );
      }

      // Commit before dispatch and checkpoint afterwards. Stable IDs deduplicate retries.
      await session.commit();
      await execution.emit(page.data, checkpoint.pageIndex);
      checkpoint = {
        next: page.next === null ? undefined : page.next,
        pageIndex: checkpoint.pageIndex + 1,
        emittedCount: checkpoint.emittedCount + this.outputSize(page.data),
        done: page.next === null,
      };
      const nextJobData: PipelineJobData = {
        ...execution.job.data,
        __pipeline: {
          ...execution.job.data.__pipeline,
          checkpoint,
        },
      };
      await execution.job.updateData(nextJobData);
      const progress = {
        pages: checkpoint.pageIndex,
        emitted: checkpoint.emittedCount,
      };
      await execution.job.updateProgress(progress);
      await execution.updateProgress(progress);
      if (checkpoint.done) return;
    }
  }

  private outputSize(value: unknown): number {
    if (Array.isArray(value)) return value.length;
    return value == null ? 0 : 1;
  }
}

function isPipelinePage(
  value: unknown,
): value is PipelinePage<unknown, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.hasOwn(value, 'data') &&
    Object.hasOwn(value, 'next')
  );
}

@Injectable()
export class PipelineNodeExecutor {
  private readonly handlers = {
    MAP: new MapNodeHandler(),
    TAP: new TapNodeHandler(),
    FILTER: new FilterNodeHandler(),
    FLAT_MAP: new FlatMapNodeHandler(),
    PAGINATE: new PaginateNodeHandler(),
    FORK: new ForkNodeHandler(),
    JOIN: new JoinNodeHandler(),
    PARALLEL: new ParallelNodeHandler(),
    PIPELINE: new PipeNodeHandler(),
    FINALIZE: new FinalizeNodeHandler(),
  } satisfies Record<PipelineStepKind, PipelineNodeHandler>;

  constructor(
    private readonly scheduler: PipelineNodeScheduler,
    private readonly executionStore: PipelineExecutionStore,
    private readonly runContextStore: PipelineRunContextStore,
    private readonly compositeScheduler: PipelineCompositeScheduler,
  ) {}

  async execute(
    definition: PipelineDefinition,
    step: PipelineStepDefinition,
    job: PipelineJob,
  ): Promise<unknown> {
    const handler = this.handlers[step.kind];
    return await handler.execute({
      definition,
      step,
      job,
      emit: async (data, outputIndex) =>
        await this.scheduler.scheduleNext(definition, step, data, outputIndex),
      updateProgress: async (progress) =>
        await this.executionStore.updateNodeProgress(
          job.data.__pipeline.runId,
          job.data.__pipeline.nodeId,
          progress,
        ),
      openContext: async () =>
        await this.runContextStore.open(job.data.__pipeline.runId),
      dispatchFork: async (input, outputs) =>
        await this.compositeScheduler.openFork(
          definition,
          step,
          job,
          input,
          outputs,
        ),
      dispatchParallel: async (input) =>
        await this.compositeScheduler.openParallel(
          definition,
          step,
          job,
          input,
        ),
      dispatchPipeline: async (input) =>
        await this.compositeScheduler.openPipeline(
          definition,
          step,
          job,
          input,
        ),
    });
  }
}
