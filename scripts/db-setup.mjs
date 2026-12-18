import { readdirSync, readFileSync } from 'node:fs';
import { createPool } from '../src/db/postgres.js';

const pool = createPool();
const client = await pool.connect();
try {
  const found = await client.query(
    "SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='users'"
  );
  const cols = new Set(found.rows.map(row => row.column_name));
  if (cols.size && ['role', 'email_verified', 'failed_logins', 'locked_until'].some(c => !cols.has(c))) {
    throw new Error('Tabela users este din schema veche. Foloseste o baza noua (de ex. admitere360_v2), nu sterge datele vechi.');
  }
  await client.query('BEGIN');
  const sql = new URL('../sql/', import.meta.url);
  for (const f of readdirSync(sql).sort()) await client.query(readFileSync(new URL(f, sql), 'utf8'));
  await client.query('COMMIT');
  console.log('PASS - schema PostgreSQL din sql/');
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
