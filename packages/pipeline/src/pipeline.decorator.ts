import { applyDecorators, Injectable, SetMetadata, Type } from '@nestjs/common';

export const PIPELINE_METADATA = Symbol('pipeline:definition');

export function Pipeline(name: string): ClassDecorator {
  if (!name.trim()) throw new Error('Pipeline name must not be empty');
  return applyDecorators(Injectable(), SetMetadata(PIPELINE_METADATA, name));
}

export function getPipelineName(target: Type<unknown>): string | undefined {
  return Reflect.getMetadata(PIPELINE_METADATA, target) as string | undefined;
}
