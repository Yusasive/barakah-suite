import { describe, expect, it } from 'vitest';
import { AVATAR_PIXELS, centerSquare, MAX_CHOSEN_BYTES, problemWith } from './avatar-image';

describe('cropping a profile picture to a square', () => {
  it('takes the middle of a wide picture', () => {
    expect(centerSquare(400, 200)).toEqual({ x: 100, y: 0, size: 200 });
  });
  it('takes the middle of a tall picture', () => {
    expect(centerSquare(200, 500)).toEqual({ x: 0, y: 150, size: 200 });
  });
  it('keeps a square picture whole', () => {
    expect(centerSquare(300, 300)).toEqual({ x: 0, y: 0, size: 300 });
  });
  it('never goes outside the picture, whatever its shape', () => {
    for (const [w, h] of [
      [1, 1],
      [3, 7],
      [4032, 3024],
      [3024, 4032],
      [999, 1000],
    ] as const) {
      const { x, y, size } = centerSquare(w, h);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x + size).toBeLessThanOrEqual(w);
      expect(y + size).toBeLessThanOrEqual(h);
    }
  });
  it('sends a size the server accepts (it takes 32 to 1024 pixels)', () => {
    expect(AVATAR_PIXELS).toBeGreaterThanOrEqual(32);
    expect(AVATAR_PIXELS).toBeLessThanOrEqual(1024);
  });
});

describe('choosing a file', () => {
  it('accepts a picture of reasonable size', () => {
    expect(problemWith({ type: 'image/jpeg', size: 3_000_000 })).toBeNull();
    expect(problemWith({ type: 'image/png', size: 100 })).toBeNull();
    expect(problemWith({ type: 'image/heic', size: 2_000_000 })).toBeNull(); // the browser decides whether it can read it
  });
  it('says what is wrong with something that is not a picture, or is enormous', () => {
    expect(problemWith({ type: 'application/pdf', size: 1000 })).toMatch(/Choose a picture/);
    expect(problemWith({ type: '', size: 1000 })).toMatch(/Choose a picture/);
    expect(problemWith({ type: 'image/jpeg', size: MAX_CHOSEN_BYTES + 1 })).toMatch(/too large/);
  });
});
