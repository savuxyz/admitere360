// Test real Node -> PostgreSQL, in tranzactie anulata la sfarsit.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPool, getProfileByUserId } from '../src/db/postgres.js';

const pool = createPool();
const client = await pool.connect();
const unique = randomUUID();
try {
  await client.query('BEGIN');
  const ids = [];
  for (const first of ['andrei', 'maria']) {
    const r = await client.query(
      'INSERT INTO public.users (email,password_hash) VALUES ($1,$2) RETURNING id',
      [first + '-' + unique + '@example.test', 'fake-test-hash-no-login']
    );
    ids.push(r.rows[0].id);
  }
  await client.query(
    'INSERT INTO public.profiles (user_id,first_name,last_name) VALUES ($1,$2,$3)',
    [ids[0], 'Andrei', 'Popescu']
  );
  await client.query(
    'INSERT INTO public.education (user_id,high_school,graduation_year,bac_average) VALUES ($1,$2,$3,$4)',
    [ids[0], 'Liceul Meridian', 2026, 9.25]
  );
  await client.query('INSERT INTO public.profiles (user_id) VALUES ($1)', [ids[1]]);
  console.log('PASS 1 - INSERT: doua profiluri, dintre care unul incomplet');

  const first = await getProfileByUserId(client, ids[0]);
  assert.equal(first.first_name, 'Andrei');
  assert.equal(Number(first.bac_average), 9.25);
  assert.equal((await getProfileByUserId(client, ids[1])).first_name, null);
  console.log('PASS 2 - SELECT/JOIN: profiles + education');

  await client.query('UPDATE public.profiles SET address_locality = $1, current_step = 2 WHERE user_id = $2', ['Iasi', ids[0]]);
  const updated = await getProfileByUserId(client, ids[0]);
  assert.equal(updated.address_locality, 'Iasi');
  assert.equal(updated.current_step, 2);
  assert.equal(updated.is_complete, false);
  console.log('PASS 3 - UPDATE: profil dupa user_id');

  await client.query('SAVEPOINT duplicate_profile');
  try {
    await client.query('INSERT INTO public.profiles (user_id) VALUES ($1)', [ids[0]]);
    throw new Error('A fost acceptat un profil duplicat!');
  } catch (e) {
    if (e.code !== '23505') throw e;
    await client.query('ROLLBACK TO SAVEPOINT duplicate_profile');
  }
  await client.query('SAVEPOINT orphan_profile');
  try {
    await client.query('INSERT INTO public.profiles (user_id) VALUES ($1)', [randomUUID()]);
    throw new Error('A fost acceptat un profil fara cont!');
  } catch (e) {
    if (e.code !== '23503') throw e;
    await client.query('ROLLBACK TO SAVEPOINT orphan_profile');
  }
  console.log('PASS 4 - UNIQUE si FOREIGN KEY: asociere corecta');

  await client.query('ROLLBACK');
  const check = await client.query('SELECT COUNT(*)::int AS n FROM public.users WHERE email LIKE $1', ['%-' + unique + '@example.test']);
  assert.equal(check.rows[0].n, 0);
  console.log('PASS 5 - ROLLBACK: testele nu au pastrat datele fictive');
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('FAIL - ' + error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
