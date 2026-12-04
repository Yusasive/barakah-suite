import type pg from 'pg';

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
