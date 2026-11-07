import { Injectable, PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';
import { DomainError } from './problem.js';

/** Validates input against a Zod schema from @barakah/contracts and reports field-level errors. */
@Injectable()
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const r = this.schema.safeParse(value);
    if (r.success) return r.data;
    throw new DomainError(
      'VALIDATION_FAILED',
      422,
      'The request has invalid fields',
      r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message, code: i.code })),
    );
  }
}
