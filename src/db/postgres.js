import pg from 'pg';

// Folosita de colegii care migreaza loginul si salvarea profilului pe PostgreSQL.
// Autorizarea trebuie facuta in backend inainte de apelurile de mai jos.
export function createPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('Lipseste DATABASE_URL. Creati .env din .env.example.');
  return new pg.Pool({ connectionString, max: 5 });
}

export async function getProfileByUserId(db, authenticatedUserId) {
  const result = await db.query(
    'SELECT p.*, e.study_country, e.high_school, e.graduation_year, e.track, e.bac_status, ' +
    'e.bac_average, e.studied_abroad, e.levels ' +
    'FROM public.profiles p LEFT JOIN public.education e ON e.user_id = p.user_id ' +
    'WHERE p.user_id = $1',
    [authenticatedUserId]
  );
  return result.rows[0] ?? null;
}

export async function tranzactie(db, fn) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const r = await fn(client);
    await client.query('COMMIT');
    return r;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
