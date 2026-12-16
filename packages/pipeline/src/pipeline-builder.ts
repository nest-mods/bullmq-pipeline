import {
  Awaitable,
  PipelineChildDefinition,
  PipelineDefinition,
  PipelineForkJoinStepConfig,
  PipelineHandler,
  PipelinePage,
  PipelinePipeStepConfig,
  PipelineStepConfig,
  PipelineStepDefinition,
} from './pipeline.types';
import {
  createPipelineChildFactory,
  PipelineChildFactory,
} from './pipeline-child';
import type { PipelineHost } from './pipeline-host';

const PIPELINE_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
function assertQueueName(value: string, label: string): void {
  if (!value.trim()) throw new Error(`${label} name must not be empty`);
  if (!PIPELINE_NAME_PATTERN.test(value)) {
    throw new Error(
      `${label} name must contain only lowercase letters, numbers, hyphens and underscores`,
    );
  }
}

interface PipelineForkFrame<Name extends string = string, Input = unknown> {
  name: Name;
  input: Input;
}

type ForkName<Stack extends readonly PipelineForkFrame[]> = Stack extends
  readonly [
    ...PipelineForkFrame[],
    PipelineForkFrame<infer Name, unknown>,
  ] ? Name
  : never;

type ForkInput<Stack extends readonly PipelineForkFrame[]> = Stack extends
  readonly [
    ...PipelineForkFrame[],
    PipelineForkFrame<string, infer Input>,
  ] ? Input
  : never;

type PopFork<Stack extends readonly PipelineForkFrame[]> = Stack extends
  readonly [...infer Rest, PipelineForkFrame]
  ? Extract<Rest, readonly PipelineForkFrame[]>
  : [];

export class PipelineBuilder<
  Input,
  Current = Input,
  ForkStack extends readonly PipelineForkFrame[] = [],
  Finalized extends boolean = false,
> {
  private readonly steps: PipelineStepDefinition[] = [];
  private readonly openForks: string[] = [];
  private readonly forkNames = new Set<string>();
  private finalized = false;
  private readonly name: string;

  constructor(name: string) {
    assertQueueName(name, 'Pipeline');
    this.name = name;
  }

  paginate<Data, Next>(
    this: PipelineBuilder<Input, Current, ForkStack, false>,
    name: string,
    handler: (
      input: Current,
      next: Next | undefined,
      context: Parameters<PipelineHandler<Current, unknown>>[1],
    ) => Awaitable<PipelinePage<Data, Next>>,
    config?: PipelineStepConfig<Current>,
  ): PipelineBuilder<Input, Data, ForkStack, false> {
    return this.addStep<Data>(name, 'PAGINATE', handler, config);
  }

  map<Output>(
    this: PipelineBuilder<Input, Current, ForkStack, false>,
    name: string,
    handler: PipelineHandler<Current, Output>,
    config?: PipelineStepConfig<Current>,
  ): PipelineBuilder<Input, Awaited<Output>, ForkStack, false> {
    return this.addStep<Awaited<Output>>(name, 'MAP', handler, config);
  }

  flatMap<Output>(
    this: PipelineBuilder<Input, Current, ForkStack, false>,
    name: string,
    handler: PipelineHandler<Current, Iterable<Output> | AsyncIterable<Output>>,
    config?: PipelineStepConfig<Current>,
  ): PipelineBuilder<Input, Output, ForkStack, false> {
    return this.addStep<Output>(name, 'FLAT_MAP', handler, config);
  }

  filter(
    this: PipelineBuilder<Input, Current, ForkStack, false>,
    name: string,
    handler: PipelineHandler<Current, boolean>,
    config?: PipelineStepConfig<Current>,
  ): PipelineBuilder<Input, Current, ForkStack, false> {
    return this.addStep<Current>(name, 'FILTER', handler, config);
  }

  tap(
    this: PipelineBuilder<Input, Current, ForkStack, false>,
    name: string,
    handler: PipelineHandler<Current, unknown>,
    config?: PipelineStepConfig<Current>,
  ): PipelineBuilder<Input, Current, ForkStack, false> {
    return this.addStep<Current>(name, 'TAP', handler, config);
  }

  parallel(
    this: PipelineBuilder<Input, Current, ForkStack, false>,
    name: string,
    childrenFactory: (
      child: PipelineChildFactory<Current>,
    ) => PipelineChildDefinition[],
    config?: PipelineStepConfig<Current>,
  ): PipelineBuilder<Input, Current, ForkStack, false> {
    const children = childrenFactory(createPipelineChildFactory<Current>());
    if (!Array.isArray(children) || children.length === 0) {
      throw new Error('Pipeline parallel step must define at least one child');
    }
    const childNames = new Set<string>();
    for (const child of children) {
      assertQueueName(child.name, 'Pipeline parallel child');
      if (childNames.has(child.name)) {
        throw new Error(
          `Pipeline parallel child "${child.name}" is already defined`,
        );
      }
      childNames.add(child.name);
    }
    return this.addStep<Current>(name, 'PARALLEL', () => undefined, config, {
      parallelChildren: children,
    });
  }

  pipe<ChildInput>(
    this: PipelineBuilder<Input, Current, ForkStack, false>,
    name: string,
    childPipeline: PipelineHost<ChildInput>,
    mapInput: (input: Current) => ChildInput,
    config?: PipelinePipeStepConfig<Current>,
  ): PipelineBuilder<Input, Current, ForkStack, false> {
    const { mode = 'wait', ...stepConfig } = config ?? {};
    const child = createPipelineChildFactory<Current>()(
      name,
      childPipeline,
      mapInput,
    );
    return this.addStep<Current>(
      name,
      'PIPELINE',
      () => undefined,
      stepConfig,
      {
        pipelineChild: child,
        pipelineMode: mode,
      },
    );
  }

  fork<Name extends string, Output>(
    this: PipelineBuilder<Input, Current, ForkStack, false>,
    name: Name,
    handler: PipelineHandler<Current, Iterable<Output> | AsyncIterable<Output>>,
    config?: PipelineForkJoinStepConfig<Current>,
  ): PipelineBuilder<
    Input,
    Output,
    [...ForkStack, PipelineForkFrame<Name, Current>],
    false
  > {
    assertQueueName(name, 'Pipeline fork');
    if (this.forkNames.has(name)) {
      throw new Error(`Pipeline fork "${name}" is already defined`);
    }
    this.forkNames.add(name);
    this.openForks.push(name);
    const { stepName, ...stepConfig } = config ?? {};
    return this.addStep<Output>(
      stepName ?? `${name}-fork`,
      'FORK',
      handler,
      stepConfig,
      {
        forkName: name,
        internalName: stepName === undefined,
      },
    ) as unknown as PipelineBuilder<
      Input,
      Output,
      [...ForkStack, PipelineForkFrame<Name, Current>],
      false
    >;
  }

  join(
    this: PipelineBuilder<Input, Current, ForkStack, false>,
    name: ForkName<ForkStack>,
    handler: PipelineHandler<ForkInput<ForkStack>, unknown>,
    config?: PipelineForkJoinStepConfig<ForkInput<ForkStack>>,
  ): PipelineBuilder<Input, ForkInput<ForkStack>, PopFork<ForkStack>, false> {
    const expected = this.openForks.at(-1);
    if (!expected) {
      throw new Error(`Pipeline join "${String(name)}" has no matching fork`);
    }
    if (expected !== name) {
      throw new Error(
        `Pipeline join "${String(name)}" must close fork "${expected}" first`,
      );
    }
    this.openForks.pop();
    const { stepName, ...stepConfig } = config ?? {};
    return this.addStep<ForkInput<ForkStack>>(
      stepName ?? `${String(name)}-join`,
      'JOIN',
      handler,
      stepConfig,
      {
        forkName: String(name),
        internalName: stepName === undefined,
      },
    ) as unknown as PipelineBuilder<
      Input,
      ForkInput<ForkStack>,
      PopFork<ForkStack>,
      false
    >;
  }

  finalize(
    this: PipelineBuilder<Input, Current, [], false>,
    name: string,
    handler: PipelineHandler<Input, unknown>,
    config?: PipelineStepConfig<Input>,
  ): PipelineBuilder<Input, Input, [], true> {
    if (this.openForks.length > 0) {
      throw new Error(
        `Pipeline "${this.name}" cannot finalize before fork "${
          this.openForks.at(-1)
        }" is closed`,
      );
    }
    if (this.finalized) {
      throw new Error(
        `Pipeline "${this.name}" already defines a finalize step`,
      );
    }
    const builder = this.addStep<Input>(name, 'FINALIZE', handler, config);
    this.finalized = true;
    return builder;
  }

  toDefinition(
    this: PipelineBuilder<Input, Current, [], Finalized>,
  ): PipelineDefinition<Input> {
    if (this.steps.length === 0) {
      throw new Error(`Pipeline "${this.name}" must define at least one step`);
    }
    if (this.steps.at(-1)?.kind === 'PAGINATE') {
      throw new Error(
        `Pipeline "${this.name}" cannot end with a paginate step because its page data has no consumer`,
      );
    }
    if (this.openForks.length > 0) {
      throw new Error(
        `Pipeline "${this.name}" has unclosed fork "${this.openForks.at(-1)}"`,
      );
    }
    return { name: this.name, steps: [...this.steps] };
  }

  private addStep<Output>(
    name: string,
    kind: PipelineStepDefinition['kind'],
    handler: PipelineStepDefinition['handler'],
    config?: Pick<PipelineStepDefinition, 'jobOptions' | 'workerOptions'>,
    metadata: {
      forkName?: string;
      internalName?: boolean;
      parallelChildren?: PipelineChildDefinition[];
      pipelineChild?: PipelineChildDefinition;
      pipelineMode?: PipelineStepDefinition['pipelineMode'];
    } = {},
  ): PipelineBuilder<Input, Output, ForkStack> {
    if (this.finalized) {
      throw new Error(
        `Pipeline "${this.name}" cannot define steps after finalize`,
      );
    }
    if (!metadata.internalName) assertQueueName(name, 'Pipeline step');
    if (typeof handler !== 'function') {
      throw new Error(`Pipeline step "${name}" must provide a handler`);
    }
    if (this.steps.some((step) => step.name === name)) {
      throw new Error(`Pipeline step "${name}" is already defined`);
    }
    const concurrency = config?.workerOptions?.concurrency;
    if (
      concurrency !== undefined &&
      (!Number.isInteger(concurrency) || concurrency <= 0)
    ) {
      throw new Error(
        `Pipeline step "${name}" concurrency must be a positive integer`,
      );
    }
    if (
      config?.jobOptions !== undefined &&
      typeof config.jobOptions !== 'function'
    ) {
      throw new Error(`Pipeline step "${name}" jobOptions must be a function`);
    }
    this.steps.push({
      name,
      kind,
      handler,
      ...config,
      forkName: metadata.forkName,
      parallelChildren: metadata.parallelChildren,
      pipelineChild: metadata.pipelineChild,
      pipelineMode: metadata.pipelineMode,
    });
    return this as unknown as PipelineBuilder<
      Input,
      Output,
      ForkStack,
      Finalized
    >;
  }
}

export function definePipeline<Input>(name: string): PipelineBuilder<Input> {
  return new PipelineBuilder<Input>(name);
}
