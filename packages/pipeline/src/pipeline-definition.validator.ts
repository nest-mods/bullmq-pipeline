import { Injectable } from '@nestjs/common';
import { PipelineChildDefinition, PipelineDefinition } from './pipeline.types';

const PIPELINE_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

@Injectable()
export class PipelineDefinitionValidator {
  validate(definitions: PipelineDefinition[]): void {
    const byName = new Map(
      definitions.map((definition) => [definition.name, definition]),
    );

    for (const definition of definitions) {
      this.validateDefinition(definition);
      for (const child of this.childrenOf(definition)) {
        if (!byName.has(child.pipelineName)) {
          throw new Error(`Pipeline "${child.pipelineName}" is not registered`);
        }
      }
    }

    const visited = new Set<string>();
    const visiting = new Set<string>();
    const visit = (definition: PipelineDefinition): void => {
      if (visiting.has(definition.name)) {
        throw new Error(
          `Pipeline composition contains a cycle at "${definition.name}"`,
        );
      }
      if (visited.has(definition.name)) return;

      visiting.add(definition.name);
      for (const child of this.childrenOf(definition)) {
        visit(byName.get(child.pipelineName)!);
      }
      visiting.delete(definition.name);
      visited.add(definition.name);
    };

    for (const definition of definitions) visit(definition);
  }

  private validateDefinition(definition: PipelineDefinition): void {
    this.validateName(definition.name, 'Pipeline');
    if (definition.steps.length === 0) {
      throw new Error(
        `Pipeline "${definition.name}" must define at least one step`,
      );
    }

    const stepNames = new Set<string>();
    const openForks: string[] = [];
    let finalized = false;
    for (const [index, step] of definition.steps.entries()) {
      if ((step.kind === 'FORK' || step.kind === 'JOIN') && step.forkName) {
        this.validateName(step.forkName, 'Pipeline fork');
      } else {
        this.validateName(step.name, 'Pipeline step');
      }
      if (stepNames.has(step.name)) {
        throw new Error(`Pipeline step "${step.name}" is already defined`);
      }
      stepNames.add(step.name);
      this.validateStepConfig(
        step.name,
        step.workerOptions?.concurrency,
        step.jobOptions,
      );

      if (finalized) {
        throw new Error(
          `Pipeline "${definition.name}" cannot define steps after finalize`,
        );
      }
      if (step.kind === 'FINALIZE') {
        finalized = true;
        if (index !== definition.steps.length - 1) {
          throw new Error(
            `Pipeline "${definition.name}" finalize step must be terminal`,
          );
        }
      }
      if (step.kind === 'FORK') {
        if (!step.forkName) {
          throw new Error(`Pipeline fork step "${step.name}" has no fork name`);
        }
        openForks.push(step.forkName);
      }
      if (step.kind === 'JOIN') {
        const expected = openForks.at(-1);
        if (!expected || expected !== step.forkName) {
          throw new Error(
            `Pipeline join "${step.forkName}" does not match the current fork`,
          );
        }
        openForks.pop();
      }
      if (step.kind === 'PARALLEL') {
        this.validateChildren(step.parallelChildren);
      }
      if (step.kind === 'PIPELINE') this.validatePipe(step);
    }

    if (openForks.length > 0) {
      throw new Error(
        `Pipeline "${definition.name}" has unclosed fork "${openForks.at(-1)}"`,
      );
    }
    if (definition.steps.at(-1)?.kind === 'PAGINATE') {
      throw new Error(
        `Pipeline "${definition.name}" cannot end with a paginate step`,
      );
    }
  }

  private validateChildren(children?: PipelineChildDefinition[]): void {
    if (!children?.length) {
      throw new Error('Pipeline parallel step must define at least one child');
    }
    const names = new Set<string>();
    for (const child of children) {
      this.validateName(child.name, 'Pipeline parallel child');
      if (names.has(child.name)) {
        throw new Error(
          `Pipeline parallel child "${child.name}" is already defined`,
        );
      }
      names.add(child.name);
    }
  }

  private validatePipe(step: PipelineDefinition['steps'][number]): void {
    if (!step.pipelineChild) {
      throw new Error(`Pipeline pipe step "${step.name}" has no child`);
    }
    if (step.pipelineChild.name !== step.name) {
      throw new Error(
        `Pipeline pipe step "${step.name}" must use the same child name`,
      );
    }
    if (step.pipelineMode !== 'wait' && step.pipelineMode !== 'background') {
      throw new Error(`Pipeline pipe step "${step.name}" has invalid mode`);
    }
  }

  private validateStepConfig(
    name: string,
    concurrency?: number,
    jobOptions?: unknown,
  ): void {
    if (
      concurrency !== undefined &&
      (!Number.isInteger(concurrency) || concurrency <= 0)
    ) {
      throw new Error(
        `Pipeline step "${name}" concurrency must be a positive integer`,
      );
    }
    if (jobOptions !== undefined && typeof jobOptions !== 'function') {
      throw new Error(`Pipeline step "${name}" jobOptions must be a function`);
    }
  }

  private validateName(value: string, label: string): void {
    if (!value.trim()) throw new Error(`${label} name must not be empty`);
    if (!PIPELINE_NAME_PATTERN.test(value)) {
      throw new Error(
        `${label} name must contain only lowercase letters, numbers, hyphens and underscores`,
      );
    }
  }

  private childrenOf(definition: PipelineDefinition) {
    return definition.steps.flatMap((step) => [
      ...(step.parallelChildren || []),
      ...(step.pipelineChild ? [step.pipelineChild] : []),
    ]);
  }
}
