import { z } from 'zod';

export const transitionSchema = z.object({
  comment: z.string().trim().max(1000).optional(),

  expectedVersion: z.number().int().min(1).optional(),
});

export const workflowSettingsSchema = z
  .object({
    steps: z.union([z.literal(1), z.literal(2)]).optional(),

    threshold: z
      .string()
      .regex(/^\d{1,15}$/, 'Whole kobo only')
      .nullable()
      .optional(),
    approverRoleId: z.string().uuid().nullable().optional(),
    separationOfDuties: z.boolean().optional(),

    enabled: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');

export const workflowActionParam = z.string().regex(/^[a-z_]{2,30}$/);
