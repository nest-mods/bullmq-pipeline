import { Injectable } from '@nestjs/common';
import { PipelineDefinition } from './pipeline.types';

@Injectable()
export class PipelineRegistry {
  private readonly definitions = new Map<string, PipelineDefinition>();

  register(definition: PipelineDefinition): void {
    if (this.definitions.has(definition.name)) {
      throw new Error(`Pipeline "${definition.name}" is already registered`);
    }
    this.definitions.set(definition.name, definition);
  }

  get(name: string): PipelineDefinition {
    const definition = this.definitions.get(name);
    if (!definition) throw new Error(`Pipeline "${name}" is not registered`);
    return definition;
  }

  list(): PipelineDefinition[] {
    return [...this.definitions.values()];
  }
}
