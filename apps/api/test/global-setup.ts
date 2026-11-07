import { resetTestDatabase } from './helpers.js';

/** Runs once before all test files: a fresh database with every migration applied. */
export default async function setup() {
  await resetTestDatabase();
}
