// Conturi si profiluri exclusiv fictive. Parola demonstrativa nu este pastrata in clar.
import { randomBytes, scryptSync } from 'node:crypto';
import { createPool } from '../src/db/postgres.js';

const pool = createPool();
const client = await pool.connect();
const password = process.env.DEMO_PASSWORD || 'demo1234';
const makeHash = (value) => {
  const salt = randomBytes(16);
  return 'scrypt$' + salt.toString('hex') + '$' + scryptSync(value, salt, 64).toString('hex');
};
const users = [
  { email: 'ana@exemplu.demo', role: 'candidate', last: 'Popescu', first: 'Ana', school: 'Colegiul Exemplu', year: 2026, bac: 9.25 },
  { email: 'operator@aurora.demo', role: 'operator' },
  { email: 'admin@aurora.demo', role: 'admin' },
  { email: 'andrei.popescu@example.com', role: 'candidate', last: 'Popescu', first: 'Andrei', school: 'Liceul Meridian', year: 2026, bac: 9.25 },
  { email: 'maria.ionescu@example.com', role: 'candidate', last: 'Ionescu', first: 'Maria', school: 'Colegiul Exemplu', year: 2025, bac: 8.75 }
];
try {
  await client.query('BEGIN');
  for (const user of users) {
    await client.query(
      'INSERT INTO public.users (email, password_hash, role, email_verified) VALUES ($1,$2,$3,TRUE) ON CONFLICT DO NOTHING',
      [user.email, makeHash(password), user.role]
    );
    const result = await client.query('SELECT id FROM public.users WHERE lower(email) = lower($1)', [user.email]);
    if (!user.first) continue;
    const profile = await client.query(
      'INSERT INTO public.profiles (user_id,last_name,first_name) VALUES ($1,$2,$3) ' +
      'ON CONFLICT (user_id) DO UPDATE SET last_name=EXCLUDED.last_name,first_name=EXCLUDED.first_name RETURNING id',
      [result.rows[0].id, user.last, user.first]
    );
    await client.query(
      'INSERT INTO public.education (profile_id,high_school,graduation_year,bac_average) VALUES ($1,$2,$3,$4) ' +
      'ON CONFLICT (profile_id) DO UPDATE SET high_school=EXCLUDED.high_school, ' +
      'graduation_year=EXCLUDED.graduation_year,bac_average=EXCLUDED.bac_average',
      [profile.rows[0].id, user.school, user.year, user.bac]
    );
  }
  await client.query('COMMIT');
  console.log('PASS - demo: cele 3 conturi din README + Andrei si Maria cu profiluri fictive');
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
