import { tranzactie } from './db/postgres.js';

const MESAJE = {
  program: 'Programul nu există sau nu mai primește candidaturi.',
  dublura: 'Ai deja o candidatură la acest program.',
  inexistenta: 'Candidatura nu există.',
  trimisa: 'Candidatura a fost deja trimisă.',
  termen: 'Perioada de înscriere la acest program s-a încheiat.',
  schimbat: 'Dosarul s-a schimbat între timp. Verifică-l și trimite din nou.',
};
const DESCHIS = "p.status = 'Activ' AND (p.application_deadline IS NULL OR p.application_deadline >= CURRENT_DATE)";
const CANDIDATURI = `SELECT a.id, a.status, a.submitted_at, p.code, p.university, p.faculty, p.name, p.cycle, p.academic_year,
  p.application_deadline::text AS termen, (${DESCHIS}) AS deschis
  FROM applications a JOIN programs p ON p.code = a.program_code WHERE a.candidate_id = $1`;

export function applicationRoutes({ db, send, candidat, dosar }) {
  const all = async (sql, p) => (await db.query(sql, p)).rows;
  const cere = (userId, id) => all(`${CANDIDATURI} AND a.id = $2`, [userId, id]).then((r) => r[0]);

  const handlers = {
    programe: async (req, res) => {
      const u = await candidat(req, res);
      if (!u) return;
      const rows = await all(
        `SELECT p.*, p.application_deadline::text AS termen, (${DESCHIS}) AS deschis, a.id IS NOT NULL AS aplicat
         FROM programs p LEFT JOIN applications a ON a.program_code = p.code AND a.candidate_id = $1
         WHERE p.status = 'Activ' ORDER BY p.university, p.faculty, p.cycle, p.name`, [u.id]);
      send(res, 200, {
        programe: rows.map((p) => ({
          cod: p.code, universitate: p.university, oras: p.city, facultate: p.faculty, denumire: p.name, ciclu: p.cycle,
          durata: p.duration_years, limba: p.language, finantare: p.funding, an: p.academic_year,
          termen: p.termen, deschis: p.deschis, aplicat: p.aplicat,
        })),
      });
    },

    lista: async (req, res) => {
      const u = await candidat(req, res);
      if (!u) return;
      const rows = await all(`${CANDIDATURI} ORDER BY p.application_deadline NULLS LAST, a.created_at`, [u.id]);
      const lipsa = {};
      for (const a of rows) {
        if (a.status === 'Ciornă') lipsa[a.cycle] ??= (await dosar(u.id, a.cycle)).deCompletat;
      }
      send(res, 200, {
        candidaturi: rows.map((a) => ({
          id: a.id, status: a.status, trimisaLa: a.submitted_at, program: a.code, universitate: a.university, facultate: a.faculty,
          denumire: a.name, ciclu: a.cycle, an: a.academic_year, termen: a.termen, deschis: a.deschis,
          deCompletat: a.status === 'Ciornă' ? lipsa[a.cycle] : [],
        })),
      });
    },

    creeaza: async (req, res, _id, b) => {
      const u = await candidat(req, res);
      if (!u) return;
      const cod = typeof b.program === 'string' ? b.program : '';
      const [program] = await all(`SELECT p.code FROM programs p WHERE p.code = $1 AND ${DESCHIS}`, [cod]);
      if (!program) return send(res, 404, { eroare: MESAJE.program });
      const [a] = await all(
        'INSERT INTO applications (candidate_id, program_code) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id', [u.id, cod]);
      if (!a) return send(res, 409, { eroare: MESAJE.dublura });
      send(res, 201, { id: a.id, status: 'Ciornă' });
    },

    sterge: async (req, res, id) => {
      const u = await candidat(req, res);
      if (!u) return;
      const r = await db.query("DELETE FROM applications WHERE id = $1 AND candidate_id = $2 AND status = 'Ciornă'", [id, u.id]);
      if (r.rowCount) return send(res, 200, { ok: true });
      if (await cere(u.id, id)) return send(res, 409, { eroare: MESAJE.trimisa });
      send(res, 404, { eroare: MESAJE.inexistenta });
    },

    // dosarul se verifica din nou aici, nu doar in interfata (M09)
    trimite: async (req, res, id) => {
      const u = await candidat(req, res);
      if (!u) return;
      const a = await cere(u.id, id);
      if (!a) return send(res, 404, { eroare: MESAJE.inexistenta });
      if (a.status !== 'Ciornă') return send(res, 409, { eroare: MESAJE.trimisa });
      if (!a.deschis) return send(res, 409, { eroare: MESAJE.termen });
      const { deCompletat, documente } = await dosar(u.id, a.cycle);
      if (deCompletat.length) return send(res, 400, { eroare: 'Mai ai de completat:', deCompletat });
      const eroare = await tranzactie(db, async (client) => {
        const r = await client.query("UPDATE applications SET status = 'Trimisă', submitted_at = now() WHERE id = $1 AND status = 'Ciornă'", [id]);
        if (!r.rowCount) return MESAJE.trimisa;
        const d = await client.query(
          `INSERT INTO application_documents (application_id, document_version_id, requested_type)
           SELECT $1, current_version_id, document_type_code FROM documents WHERE id = ANY($2) AND owner_id = $3`,
          [id, documente.map((x) => x.id), u.id]);
        if (d.rowCount !== documente.length) throw Object.assign(new Error('dosar schimbat'), { status: 409, mesaj: MESAJE.schimbat });
      });
      if (eroare) return send(res, 409, { eroare });
      send(res, 200, { status: 'Trimisă', mesaj: 'Candidatura a fost trimisă. În demo trimiterea este simulată, dosarul nu ajunge la universitate.' });
    },
  };

  const ID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
  const rute = [
    ['GET', /^\/api\/programs$/, handlers.programe],
    ['GET', /^\/api\/applications$/, handlers.lista],
    ['POST', /^\/api\/applications$/, handlers.creeaza],
    ['DELETE', new RegExp(`^/api/applications/${ID}$`), handlers.sterge],
    ['POST', new RegExp(`^/api/applications/${ID}/trimite$`), handlers.trimite],
  ];
  return (method, path) => {
    for (const [m, re, handler] of rute) {
      const match = m === method && re.exec(path);
      if (match) return { handler: (req, res, body) => handler(req, res, match[1], body) };
    }
  };
}
