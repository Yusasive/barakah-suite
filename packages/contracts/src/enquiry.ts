import { z } from 'zod';

const text = (max: number) => z.string().trim().max(max);

/** A contact or demo request from the public site. `website` is a hidden field only a robot fills in. */
export const enquirySchema = z
  .object({
    kind: z.enum(['contact', 'demo']),
    name: text(120).min(2),
    email: text(200).email(),
    phone: text(40).optional(),
    business: text(120).optional(),
    message: text(1000).optional(),
    website: text(200).optional(),
  })
  .strict();
