import { seedPlans } from './seed-plans.js';

const url = process.env.DATABASE_MIGRATOR_URL;
if (!url) throw new Error('DATABASE_MIGRATOR_URL is not set');
console.log(
  `Seeded ${await seedPlans(url)} plan(s). These are EXAMPLE prices for development only.`,
);
