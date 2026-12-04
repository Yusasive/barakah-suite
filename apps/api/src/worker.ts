import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

process.env.JOBS_ENABLED = 'true';
const app = await NestFactory.createApplicationContext(AppModule);
app.enableShutdownHooks();
