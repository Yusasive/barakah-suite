import {
  REQUIRED_TRAINING_VIDEO_IDS,
  TRAINING_TOPICS,
  TRAINING_WATCH_PCT,
} from '@barakah/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, type Platform } from './platform-helpers.js';

let P: Platform;
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
});

async function applyPartner(tag: string): Promise<string> {
  const applied = await P.http
    .post('/partner/auth/apply')
    .send({
      name: 'Hauwa Sani',
      email: `hauwa.${tag}.${P.stamp}@partner.test`,
      password: 'Harmattan-wind-2026',
      category: 'referral',
      locationState: 'Kano',
    })
    .expect(201);
  return applied.body.accessToken as string;
}

const progress = (token: string, videoId: string, watchedPct: number) =>
  P.http
    .post('/partner/onboarding/training/progress')
    .set('Authorization', `Bearer ${token}`)
    .send({ videoId, watchedPct });

const complete = (token: string) =>
  P.http.post('/partner/onboarding/training').set('Authorization', `Bearer ${token}`).send({});

describe('partner training videos', () => {
  it('records how much of a video was watched, only ever upwards, and only for training videos', async () => {
    const token = await applyPartner('a');
    const video = REQUIRED_TRAINING_VIDEO_IDS[0]!;

    expect((await progress(token, video, 42.7).expect(200)).body.watchedPct).toBe(42);
    // watching again from the start does not lower it
    expect((await progress(token, video, 10).expect(200)).body.watchedPct).toBe(42);
    expect((await progress(token, video, 91).expect(200)).body.watchedPct).toBe(91);

    const read = await P.get(token, '/partner/onboarding/training').expect(200);
    expect(read.body).toEqual({ requiredPct: TRAINING_WATCH_PCT, watched: { [video]: 91 } });

    await progress(token, 'not-a-video', 100).expect(404);
    await progress(token, video, 120).expect(422);
  });

  it(`completes only once every topic's video is watched to ${TRAINING_WATCH_PCT}%`, async () => {
    const token = await applyPartner('b');
    const [first, ...rest] = REQUIRED_TRAINING_VIDEO_IDS;

    // an optional extra video does not stand in for a topic's required one
    const extra = TRAINING_TOPICS[0]!.videos[1]!.id;
    await progress(token, extra, 100).expect(200);
    for (const id of rest) await progress(token, id, 100).expect(200);
    await progress(token, first!, TRAINING_WATCH_PCT - 1).expect(200);
    const refused = await complete(token).expect(409);
    expect(refused.body.code ?? refused.body.error?.code).toBe('TRAINING_INCOMPLETE');

    await progress(token, first!, TRAINING_WATCH_PCT).expect(200);
    await complete(token).expect(201);
    const me = await P.get(token, '/partner/me').expect(200);
    expect(me.body.trainingCompletedAt ?? me.body.partner?.trainingCompletedAt).toBeTruthy();
  });
});
