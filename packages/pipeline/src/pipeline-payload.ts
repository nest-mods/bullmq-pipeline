import type { PipelineJsonValue } from './pipeline.types';

export function normalizePipelinePayload(
  value: unknown,
  label: string,
): PipelineJsonValue {
  try {
    return normalizePlainJsonValue(value, new Set<object>());
  } catch {
    throw new Error(`${label} must be a plain JSON value`);
  }
}

function normalizePlainJsonValue(
  value: unknown,
  ancestors: Set<object>,
): PipelineJsonValue {
  if (value === null) return null;
  if (typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('non-finite number');
    return value;
  }
  if (typeof value !== 'object') throw new Error('unsupported JSON value');

  if (ancestors.has(value)) throw new Error('circular JSON value');
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return Array.from(
        value,
        (
          item,
        ) => (item === undefined
          ? null
          : normalizePlainJsonValue(item, ancestors)),
      );
    }

    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error('non-plain JSON object');
    }
    if (Object.getOwnPropertySymbols(value).length > 0) {
      throw new Error('symbol JSON key');
    }
    const normalized: Record<string, PipelineJsonValue> = {};
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue;
      normalized[key] = normalizePlainJsonValue(item, ancestors);
    }
    return normalized;
  } finally {
    ancestors.delete(value);
  }
}
