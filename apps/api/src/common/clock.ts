import { Injectable } from '@nestjs/common';

/** Wall-clock time, injectable so tests can move time (token expiry, lockouts) without waiting. */
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}
