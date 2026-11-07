import { seedPlans } from '../src/billing/seed-plans.js';
import { resetTestDatabase, url } from './helpers.js';

/** Runs once before all test files: a fresh database with every migration applied. */
export default async function setup() {
  await resetTestDatabase();
  await seedPlans(url('barakah_migrator', 'migrator_dev')); // the default plan catalogue, with example prices
}
