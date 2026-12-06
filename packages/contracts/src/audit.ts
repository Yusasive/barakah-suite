import { z } from 'zod';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const word = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9_:.-]+$/i);

export const auditQuerySchema = z.object({
  from: date.optional(),
  to: date.optional(),
  actorId: z.string().uuid().optional(),
  module: word.optional(),
  action: word.optional(),
  entityType: word.optional(),
  entityId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(200).optional(),
});
export type AuditQuery = z.infer<typeof auditQuerySchema>;

export const auditExportSchema = z
  .object({
    from: date,
    to: date,
    module: word.optional(),
    action: word.optional(),
    actorId: z.string().uuid().optional(),
  })
  .refine((v) => v.from <= v.to, { message: 'from must not be after to', path: ['to'] })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= 366, {
    message: 'Export at most 366 days at a time',
    path: ['to'],
  });
