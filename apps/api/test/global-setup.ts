import { seedPlans } from '../src/billing/seed-plans.js';
import { resetTestDatabase, url } from './helpers.js';

export default async function setup() {
  await resetTestDatabase();
  await seedPlans(url('barakah_migrator', 'migrator_dev')); // the default plan catalogue, with example prices
}
