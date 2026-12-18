import { tranzactie } from './db/postgres.js';
import { ID, rutare } from './rute.js';

const MESAJE = {
  program: 'Programul nu există sau nu mai primește candidaturi.',
  dublura: 'Ai deja o candidatură la acest program.',
  inexistenta: 'Candidatura nu există.',
  trimisa: 'Candidatura a fost deja trimisă.',
  termen: 'Perioada de înscriere la acest program s-a încheiat.',
  optiuni: 'Alege opțiunile de finanțare din cele ale programului, fiecare o singură dată.',
  acorduri: 'Bifează toate acordurile obligatorii.',
  universitati: 'Poți aplica la cel mult 3 universități pentru un ciclu de studii.',
  specializari: 'Poți aplica la cel mult 3 specializări la o universitate.',
  schimbat: 'Dosarul s-a schimbat între timp. Verifică-l și trimite din nou.',
};
// la completari candidatul schimba documentele si trimite din nou (ADMITERE-93)
const DE_TRIMIS = ['Ciornă', 'Completări cerute'];
const DESCHIS = "p.status = 'Activ' AND (p.application_deadline IS NULL OR p.application_deadline >= CURRENT_DATE)";
const MAX_UNIVERSITATI = 3;
const MAX_SPECIALIZARI = 3;
const CANDIDATURI = `SELECT a.id, a.status, a.status_note, a.submitted_at, a.options, a.needs_housing, p.code, p.university, p.city, p.faculty, p.name, p.cycle,
  p.academic_year, p.language, p.study_form, p.funding, to_char(p.application_start, 'DD.MM.YYYY') AS inceput, p.application_start > CURRENT_DATE AS devreme,
  p.application_deadline::text AS termen, (${DESCHIS}) AS deschis
  FROM applications a JOIN programs p ON p.code = a.program_code WHERE a.candidate_id = $1`;

// [{ prioritate, finantare }], cu finantari care exista la program („Buget / Taxă”)
function optiuniCorecte(optiuni, finantare) {
  if (!Array.isArray(optiuni) || !optiuni.length) return false;
  const permise = finantare.split('/').map((x) => x.trim());
  const unice = (camp) => new Set(optiuni.map((o) => o[camp])).size === optiuni.length;
  return optiuni.every((o) => o && Number.isInteger(o.prioritate) && o.prioritate >= 1 && o.prioritate <= 99 && permise.includes(o.finantare))
    && unice('prioritate') && unice('finantare');
}

export function applicationRoutes({ db, send, candidat, dosar }) {
  const all = async (sql, p) => (await db.query(sql, p)).rows;
  const cere = (userId, id) => all(`${CANDIDATURI} AND a.id = $2`, [userId, id]).then((r) => r[0]);

  const handlers = {
    programe: async (req, res) => {
      const u = await candidat(req, res);
      if (!u) return;
      const rows = await all(
        `SELECT p.*, p.application_start::text AS inceput, p.application_deadline::text AS termen, (${DESCHIS}) AS deschis, a.id IS NOT NULL AS aplicat, s.user_id IS NOT NULL AS salvat
         FROM programs p LEFT JOIN applications a ON a.program_code = p.code AND a.candidate_id = $1
         LEFT JOIN saved_programs s ON s.program_code = p.code AND s.user_id = $1
         WHERE p.status = 'Activ' ORDER BY p.university, p.faculty, p.cycle, p.name`, [u.id]);
      send(res, 200, {
        programe: rows.map((p) => ({
          cod: p.code, universitate: p.university, oras: p.city, facultate: p.faculty, denumire: p.name, ciclu: p.cycle,
          durata: p.duration_years, forma: p.study_form, limba: p.language, finantare: p.funding, an: p.academic_year,
          inscriereDeLa: p.inceput, termen: p.termen, regulament: p.regulation_url, deschis: p.deschis, aplicat: p.aplicat, salvat: p.salvat,
        })),
      });
    },

    // semnul de pe cardul programului
    salveaza: async (req, res, cod, b) => {
      const u = await candidat(req, res);
      if (!u) return;
      if (typeof b.salvat !== 'boolean') return send(res, 400, { eroare: 'Cerere invalidă.' });
      if (!(await all('SELECT 1 FROM programs WHERE code = $1', [cod])).length) return send(res, 404, { eroare: 'Programul nu există.' });
      await db.query(b.salvat ? 'INSERT INTO saved_programs (user_id, program_code) VALUES ($1, $2) ON CONFLICT DO NOTHING'
        : 'DELETE FROM saved_programs WHERE user_id = $1 AND program_code = $2', [u.id, cod]);
      send(res, 200, { salvat: b.salvat });
    },

    lista: async (req, res) => {
      const u = await candidat(req, res);
      if (!u) return;
      const rows = await all(`${CANDIDATURI} ORDER BY p.application_deadline NULLS LAST, a.created_at`, [u.id]);
      const lipsa = {};
      for (const a of rows) {
        if (DE_TRIMIS.includes(a.status)) lipsa[a.cycle] ??= (await dosar(u.id, a.cycle)).deCompletat;
      }
      send(res, 200, {
        candidaturi: rows.map((a) => ({
          id: a.id, status: a.status, trimisaLa: a.submitted_at, program: a.code, universitate: a.university, facultate: a.faculty,
          denumire: a.name, ciclu: a.cycle, an: a.academic_year, termen: a.termen, deschis: a.deschis,
          oras: a.city, limba: a.language, forma: a.study_form, finantare: a.funding, optiuni: a.options, cazare: a.needs_housing,
          motiv: a.status_note, deCompletat: DE_TRIMIS.includes(a.status) ? lipsa[a.cycle] : [],
        })),
      });
    },

    creeaza: async (req, res, _id, b) => {
      const u = await candidat(req, res);
      if (!u) return;
      const cod = typeof b.program === 'string' ? b.program : '';
      const [program] = await all(`SELECT p.code, p.university, p.cycle, p.funding FROM programs p WHERE p.code = $1 AND ${DESCHIS}`, [cod]);
      if (!program) return send(res, 404, { eroare: MESAJE.program });
      const { optiuni, cazare = false } = b;
      if (typeof cazare !== 'boolean') return send(res, 400, { eroare: 'Cerere invalidă.' });
      // fara optiuni = ciorna simpla, ca inainte de ecranul „Creare dosar”
      if (optiuni !== undefined) {
        if (!optiuniCorecte(optiuni, program.funding)) return send(res, 400, { eroare: MESAJE.optiuni });
        if (b.acorduri !== true) return send(res, 400, { eroare: MESAJE.acorduri });
      }
      const r = await tranzactie(db, async (client) => {
        // blocam candidaturile candidatului, ca doua cereri simultane sa nu treaca de limita
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`candidaturi:${u.id}`]);
        const existente = (await client.query(
          'SELECT p.code, p.university FROM applications a JOIN programs p ON p.code = a.program_code WHERE a.candidate_id = $1 AND p.cycle = $2', [u.id, program.cycle])).rows;
        if (existente.some((x) => x.code === cod)) return { eroare: MESAJE.dublura };
        if (existente.filter((x) => x.university === program.university).length >= MAX_SPECIALIZARI) return { eroare: MESAJE.specializari };
        if (new Set([...existente.map((x) => x.university), program.university]).size > MAX_UNIVERSITATI) return { eroare: MESAJE.universitati };
        return (await client.query(
          'INSERT INTO applications (candidate_id, program_code, options, needs_housing, agreed_at) VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN now() END) RETURNING id',
          [u.id, cod, JSON.stringify((optiuni ?? []).map(({ prioritate, finantare }) => ({ prioritate, finantare }))), cazare, b.acorduri === true])).rows[0];
      });
      if (r.eroare) return send(res, 409, { eroare: r.eroare });
      send(res, 201, { id: r.id, status: 'Ciornă' });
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
      if (!DE_TRIMIS.includes(a.status)) return send(res, 409, { eroare: MESAJE.trimisa });
      if (a.status === 'Ciornă' && !a.deschis) return send(res, 409, { eroare: MESAJE.termen });
      if (a.status === 'Ciornă' && a.devreme) return send(res, 409, { eroare: `Înscrierea la acest program începe pe ${a.inceput}.` });
      const { deCompletat, documente } = await dosar(u.id, a.cycle);
      if (deCompletat.length) return send(res, 400, { eroare: 'Mai ai de completat:', deCompletat });
      const eroare = await tranzactie(db, async (client) => {
        const r = await client.query("UPDATE applications SET status = 'Trimisă', status_note = NULL, submitted_at = now() WHERE id = $1 AND status = $2", [id, a.status]);
        if (!r.rowCount) return MESAJE.trimisa;
        await client.query('DELETE FROM application_documents WHERE application_id = $1', [id]);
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

  return rutare([
    ['GET', '/api/programs', handlers.programe],
    ['PUT', '/api/programs/([A-Z0-9-]{3,20})/salvat', handlers.salveaza],
    ['GET', '/api/applications', handlers.lista],
    ['POST', '/api/applications', handlers.creeaza],
    ['DELETE', `/api/applications/${ID}`, handlers.sterge],
    ['POST', `/api/applications/${ID}/trimite`, handlers.trimite],
  ]);
}
