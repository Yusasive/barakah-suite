import type pg from 'pg';

/**
 * An idle database connection can be cut at any moment (a restart, a failover, an administrator). Node treats an error on an
 * idle pooled connection with no listener as fatal and takes the whole process down. With a listener the pool simply drops
 * that connection and opens a new one on the next request.
 */
export function survivePoolErrors(pool: pg.Pool, name: string): void {
  pool.on('error', (err) => {
    // One structured line; no connection string, no query text.
    console.warn(
      JSON.stringify({
        level: 'warn',
        msg: 'idle database connection lost; the pool will replace it',
        pool: name,
        error: err.message,
      }),
    );
  });
}
