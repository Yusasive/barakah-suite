import { z } from 'zod';

export const transitionSchema = z.object({
  comment: z.string().trim().max(1000).optional(),
  /** Optional optimistic lock: the version the caller last saw. */
  expectedVersion: z.number().int().min(1).optional(),
});

export const workflowSettingsSchema = z
  .object({
    steps: z.union([z.literal(1), z.literal(2)]).optional(),
    /** Kobo as an integer string, so large amounts never lose precision. Null removes the threshold. */
    threshold: z
      .string()
      .regex(/^\d{1,15}$/, 'Whole kobo only')
      .nullable()
      .optional(),
    approverRoleId: z.string().uuid().nullable().optional(),
    separationOfDuties: z.boolean().optional(),
    /** Only for workflows where approval is optional (a sales invoice). */
    enabled: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');

export const workflowActionParam = z.string().regex(/^[a-z_]{2,30}$/);
