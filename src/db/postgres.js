import pg from 'pg';

// Folosita de colegii care migreaza loginul si salvarea profilului pe PostgreSQL.
// Autorizarea trebuie facuta in backend inainte de apelurile de mai jos.
export function createPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('Lipseste DATABASE_URL. Creati .env din .env.example.');
  return new pg.Pool({ connectionString, max: 5 });
}

export async function getProfileByUserId(db, authenticatedUserId) {
  const result = await db.query(
    'SELECT p.*, e.high_school, e.graduation_year, e.bac_average ' +
    'FROM public.profiles p LEFT JOIN public.education e ON e.profile_id = p.id ' +
    'WHERE p.user_id = $1',
    [authenticatedUserId]
  );
  return result.rows[0] ?? null;
}
