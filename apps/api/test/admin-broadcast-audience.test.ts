import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, type Platform } from './platform-helpers.js';

// ADM-06: staff see how many businesses a broadcast reaches before sending, and the send reaches exactly those.
let P: Platform;
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
});

describe('broadcast audience [ADM-06]', () => {
  it('the preview count is what the send reaches, each business once', async () => {
    await P.business(`Audience Co ${Date.now()}`, { confirm: true });
    const { token } = await P.staff('super_admin');
    const preview = await P.get(token, '/admin/broadcasts/audience').expect(200);
    expect(preview.body.businesses).toBeGreaterThan(0);
    const draft = await P.post(token, '/admin/broadcasts', {
      title: 'Planned maintenance',
      body: 'Short window tonight.',
      channel: 'in_app',
      audienceFilter: {},
    }).expect(201);
    const sent = await P.post(token, `/admin/broadcasts/${draft.body.id}/send`).expect(200);
    expect(sent.body.recipientCount).toBe(preview.body.businesses);
    const kyc = await P.staff('kyc_reviewer');
    await P.get(kyc.token, '/admin/broadcasts/audience').expect(403);
  });
});
