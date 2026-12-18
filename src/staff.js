// ADMITERE-92/93 | Operatorul (personalul facultatii) si administratorul.
// Cine ce are voie: matricea din ADMITERE-53. Administratorul nu are nicio ruta spre profiluri, dosare sau documente.
import { tranzactie } from './db/postgres.js';
import { MAX_MB } from './documents.js';
import { dataCorecta } from './models/ProfilCandidat.js';
import { ID, rutare } from './rute.js';

// din ce status in ce status poate trece operatorul un dosar
const TRANZITII = {
  'Trimisă': ['În verificare'],
  'În verificare': ['Completări cerute', 'Validată', 'Respinsă'],
};
const CU_MOTIV = ['Completări cerute', 'Respinsă'];
const CICLURI = ['Licență', 'Master', 'Doctorat'];
const STARI = ['Activ', 'Inactiv'];
const CERINTE = ['obligatoriu', 'conditionat', 'optional'];

const str = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const linkCorect = (v) => v.length <= 500 && /^https?:\/\/\S+$/i.test(v) && URL.canParse(v);

export function staffRoutes({ db, send, cuRol, trimiteFisier, verificaCont, hashPassword, doarVizualizare }) {
  const all = async (sql, p) => (await db.query(sql, p)).rows;
  const operator = cuRol('operator');
  const admin = cuRol('admin');
  const personal = cuRol('operator', 'admin');
  const gresit = (res, erori) => send(res, 400, { eroare: 'Corectează câmpurile marcate.', erori });
  const jurnal = (client, u, actiune, tinta) => client.query(
    'INSERT INTO audit_log (actor_email, actor_role, action, target) VALUES ($1, $2, $3, $4)', [u.email, u.role, actiune, tinta.slice(0, 300)]);

  // facultatea vine din cont, nu din cerere; ciornele nu se vad
  const DOSARE = `SELECT a.id, a.status, a.status_note, a.submitted_at, a.candidate_id, p.code, p.name, p.cycle, p.academic_year, pr.last_name, pr.first_name
    FROM applications a JOIN programs p ON p.code = a.program_code JOIN profiles pr ON pr.user_id = a.candidate_id
    WHERE p.university = $1 AND p.faculty = $2 AND a.status <> 'Ciornă'`;
  const dosarul = async (u, id) => (await all(`${DOSARE} AND a.id = $3`, [u.university, u.faculty, id]))[0];
  const rezumat = (a) => ({
    id: a.id, nr: a.id.slice(0, 8).toUpperCase(), candidat: `${a.last_name} ${a.first_name}`, status: a.status, motiv: a.status_note,
    trimisaLa: a.submitted_at, program: a.name, ciclu: a.cycle, an: a.academic_year, urmatoare: TRANZITII[a.status] ?? [],
  });
  const NU_EXISTA = { eroare: 'Dosarul nu există.' };

  // inceputul si termenul pot veni in cereri diferite, asa ca ordinea lor o verifica baza
  const scrieProgram = (fn) => tranzactie(db, fn).catch((err) => {
    if (err.constraint === 'programs_period_check') Object.assign(err, { status: 400, mesaj: 'Înscrierea trebuie să înceapă înainte de termen.' });
    throw err;
  });

  // operatorul schimba doar perioada, regulamentul si starea, administratorul tot programul
  function verificaProgram(b, complet) {
    const p = { application_deadline: b.termen === '' || b.termen == null ? null : str(b.termen), status: str(b.stare) };
    const e = {};
    if (p.application_deadline && !dataCorecta(p.application_deadline)) e.termen = 'Data nu este validă.';
    // se schimba doar daca sunt trimise, ca un formular fara ele sa nu le stearga
    if (b.inscriereDeLa !== undefined) {
      p.application_start = str(b.inscriereDeLa) || null;
      if (b.inscriereDeLa && !dataCorecta(p.application_start)) e.inscriereDeLa = 'Data nu este validă.';
    }
    if (b.regulament !== undefined) {
      p.regulation_url = str(b.regulament) || null;
      if (b.regulament && !linkCorect(p.regulation_url ?? '')) e.regulament = 'Scrie un link care începe cu http:// sau https://.';
    }
    if (!STARI.includes(p.status)) e.stare = 'Selectează o valoare din listă.';
    if (!complet) return [p, e];
    for (const [camp, coloana, max] of [['universitate', 'university', 150], ['oras', 'city', 60], ['facultate', 'faculty', 150], ['domeniu', 'domain', 150],
      ['denumire', 'name', 150], ['forma', 'study_form', 50], ['limba', 'language', 30], ['finantare', 'funding', 30]]) {
      p[coloana] = str(b[camp]);
      if (!p[coloana]) e[camp] = 'Completează câmpul.';
      else if (p[coloana].length > max) e[camp] = `Maximum ${max} de caractere.`;
    }
    p.cycle = str(b.ciclu);
    if (!CICLURI.includes(p.cycle)) e.ciclu = 'Selectează o valoare din listă.';
    p.duration_years = Number(b.durata);
    if (!Number.isInteger(p.duration_years) || p.duration_years < 1 || p.duration_years > 6) e.durata = 'Între 1 și 6 ani.';
    p.academic_year = str(b.an);
    if (!/^\d{4}-\d{4}$/.test(p.academic_year)) e.an = 'Scrie anul ca 2026-2027.';
    return [p, e];
  }

  const handlers = {
    dosare: async (req, res) => {
      const u = await operator(req, res);
      if (!u) return;
      const rows = await all(`${DOSARE} ORDER BY a.submitted_at`, [u.university, u.faculty]);
      send(res, 200, { universitate: u.university, facultate: u.faculty, dosare: rows.map(rezumat) });
    },

    dosar: async (req, res, id) => {
      const u = await operator(req, res);
      if (!u) return;
      const a = await dosarul(u, id);
      if (!a) return send(res, 404, NU_EXISTA);
      const [c] = await all(
        `SELECT u.email, p.phone, p.birth_date::text, p.citizenship, e.study_country, e.high_school, e.graduation_year, e.track, e.bac_status, e.bac_average, e.studied_abroad
         FROM users u JOIN profiles p ON p.user_id = u.id LEFT JOIN education e ON e.user_id = u.id WHERE u.id = $1`, [a.candidate_id]);
      const documente = await all(
        `SELECT v.id, t.label_ro, v.original_name, v.version_no FROM application_documents d JOIN document_versions v ON v.id = d.document_version_id
         JOIN document_types t ON t.code = d.requested_type WHERE d.application_id = $1 ORDER BY t.sort_order, v.uploaded_at`, [id]);
      send(res, 200, {
        ...rezumat(a),
        date: {
          email: c.email, telefon: c.phone, nastere: c.birth_date, cetatenie: c.citizenship, tara: c.study_country, liceu: c.high_school,
          absolvire: c.graduation_year, profil: c.track, bac: c.bac_status, medie: c.bac_average, strainatate: c.studied_abroad,
        },
        documente: documente.map((d) => ({ id: d.id, tip: d.label_ro, nume: d.original_name, versiune: d.version_no })),
      });
    },

    status: async (req, res, id, b) => {
      const u = await operator(req, res);
      if (!u) return;
      const a = await dosarul(u, id);
      if (!a) return send(res, 404, NU_EXISTA);
      const nou = str(b.status);
      const motiv = str(b.motiv);
      if (!TRANZITII[a.status]?.includes(nou)) return send(res, 409, { eroare: `Dosarul este „${a.status}” și nu poate trece în statusul cerut.` });
      if (CU_MOTIV.includes(nou) && !motiv) return gresit(res, { motiv: 'Scrie motivul, îl vede și candidatul.' });
      if (motiv.length > 500) return gresit(res, { motiv: 'Maximum 500 de caractere.' });
      const schimbat = await tranzactie(db, async (client) => {
        const r = await client.query('UPDATE applications SET status = $1, status_note = $2 WHERE id = $3 AND status = $4', [nou, CU_MOTIV.includes(nou) ? motiv : null, id, a.status]);
        if (r.rowCount) await jurnal(client, u, `Status: ${a.status} → ${nou}`, `dosar ${rezumat(a).nr}, ${a.code}`);
        return r.rowCount;
      });
      if (!schimbat) return send(res, 409, { eroare: 'Dosarul a fost schimbat între timp. Reîncarcă pagina.' });
      send(res, 200, { status: nou, mesaj: `Dosarul este acum „${nou}”.` });
    },

    // doar versiunile trimise la facultatea operatorului
    document: async (req, res, id) => {
      const u = await operator(req, res);
      if (!u) return;
      const [v] = await all(
        `SELECT v.storage_path, v.mime_type, v.original_name, a.id AS dosar, d.requested_type FROM application_documents d
         JOIN document_versions v ON v.id = d.document_version_id JOIN applications a ON a.id = d.application_id JOIN programs p ON p.code = a.program_code
         WHERE v.id = $1 AND p.university = $2 AND p.faculty = $3 AND a.status <> 'Ciornă' LIMIT 1`, [id, u.university, u.faculty]);
      if (!v) return send(res, 404, { eroare: 'Documentul nu există.' });
      if (!doarVizualizare) await jurnal(db, u, 'Document deschis', `dosar ${v.dosar.slice(0, 8).toUpperCase()}, ${v.requested_type}`);
      await trimiteFisier(res, v);
    },

    programe: async (req, res) => {
      const u = await personal(req, res);
      if (!u) return;
      const rows = await all(
        `SELECT p.*, p.application_start::text AS inceput, p.application_deadline::text AS termen, (SELECT count(*)::int FROM applications a WHERE a.program_code = p.code AND a.status <> 'Ciornă') AS dosare
         FROM programs p WHERE $1 = 'admin' OR (p.university = $2 AND p.faculty = $3) ORDER BY p.university, p.faculty, p.cycle, p.name`, [u.role, u.university, u.faculty]);
      send(res, 200, {
        programe: rows.map((p) => ({
          cod: p.code, universitate: p.university, oras: p.city, facultate: p.faculty, domeniu: p.domain, denumire: p.name, ciclu: p.cycle, durata: p.duration_years,
          forma: p.study_form, limba: p.language, finantare: p.funding, an: p.academic_year, stare: p.status,
          inscriereDeLa: p.inceput, termen: p.termen, regulament: p.regulation_url, dosare: p.dosare,
        })),
      });
    },

    programNou: async (req, res, _, b) => {
      const u = await admin(req, res);
      if (!u) return;
      const [p, e] = verificaProgram(b, true);
      p.code = str(b.cod).toUpperCase();
      if (!/^[A-Z0-9-]{3,20}$/.test(p.code)) e.cod = 'Litere, cifre și liniuțe, între 3 și 20 de caractere.';
      if (Object.keys(e).length) return gresit(res, e);
      const creat = await scrieProgram(async (client) => {
        const cols = Object.keys(p);
        const r = await client.query(`INSERT INTO programs (${cols}) VALUES (${cols.map((_c, i) => `$${i + 1}`)}) ON CONFLICT DO NOTHING`, Object.values(p));
        if (r.rowCount) await jurnal(client, u, 'Program adăugat', p.code);
        return r.rowCount;
      });
      if (!creat) return gresit(res, { cod: 'Există deja un program cu acest cod.' });
      send(res, 201, { cod: p.code, mesaj: 'Programul a fost adăugat.' });
    },

    program: async (req, res, cod, b) => {
      const u = await personal(req, res);
      if (!u) return;
      const [p, e] = verificaProgram(b, u.role === 'admin');
      if (Object.keys(e).length) return gresit(res, e);
      const salvat = await scrieProgram(async (client) => {
        const cols = Object.keys(p);
        const n = cols.length;
        const r = await client.query(
          `UPDATE programs SET ${cols.map((c, i) => `${c} = $${i + 1}`)} WHERE code = $${n + 1} AND ($${n + 2} = 'admin' OR (university = $${n + 3} AND faculty = $${n + 4}))`,
          [...Object.values(p), cod, u.role, u.university, u.faculty]);
        if (r.rowCount) await jurnal(client, u, 'Program modificat', `${cod}, ${p.status}, termen ${p.application_deadline ?? 'fără'}`);
        return r.rowCount;
      });
      if (!salvat) return send(res, 404, { eroare: 'Programul nu există.' });
      send(res, 200, { mesaj: 'Programul a fost salvat.' });
    },

    conturi: async (req, res) => {
      const u = await admin(req, res);
      if (!u) return;
      const rows = await all('SELECT id, email, role, university, faculty, active, created_at FROM users ORDER BY role, email');
      send(res, 200, {
        conturi: rows.map((c) => ({ id: c.id, email: c.email, rol: c.role, universitate: c.university, facultate: c.faculty, activ: c.active, creatLa: c.created_at, eu: c.id === u.id })),
      });
    },

    // candidatii isi fac singuri cont
    contNou: async (req, res, _, b) => {
      const u = await admin(req, res);
      if (!u) return;
      const [email, e] = verificaCont({ ...b, confirmare: b.parola, termeni: true });
      const rol = str(b.rol);
      if (!['operator', 'admin'].includes(rol)) e.rol = 'Selectează o valoare din listă.';
      const [universitate, facultate] = rol === 'operator' ? [str(b.universitate), str(b.facultate)] : [null, null];
      if (rol === 'operator' && !(await all('SELECT 1 FROM programs WHERE university = $1 AND faculty = $2 LIMIT 1', [universitate, facultate])).length)
        e.facultate = 'Selectează facultatea operatorului.';
      if (Object.keys(e).length) return gresit(res, e);
      const creat = await tranzactie(db, async (client) => {
        const r = await client.query(
          'INSERT INTO users (email, password_hash, email_verified, role, university, faculty) VALUES ($1, $2, TRUE, $3, $4, $5) ON CONFLICT DO NOTHING',
          [email, hashPassword(b.parola), rol, universitate, facultate]);
        if (r.rowCount) await jurnal(client, u, 'Cont creat', `${email}, ${rol}`);
        return r.rowCount;
      });
      if (!creat) return gresit(res, { email: 'Există deja un cont cu această adresă.' });
      send(res, 201, { mesaj: 'Contul a fost creat.' });
    },

    cont: async (req, res, id, b) => {
      const u = await admin(req, res);
      if (!u) return;
      if (typeof b.activ !== 'boolean') return send(res, 400, { eroare: 'Cerere invalidă.' });
      if (id === u.id) return send(res, 409, { eroare: 'Nu îți poți dezactiva propriul cont.' });
      const email = await tranzactie(db, async (client) => {
        const r = await client.query('UPDATE users SET active = $1 WHERE id = $2 RETURNING email', [b.activ, id]);
        if (!r.rowCount) return null;
        if (!b.activ) await client.query('DELETE FROM sessions WHERE user_id = $1', [id]);
        await jurnal(client, u, b.activ ? 'Cont activat' : 'Cont dezactivat', r.rows[0].email);
        return r.rows[0].email;
      });
      if (!email) return send(res, 404, { eroare: 'Contul nu există.' });
      send(res, 200, { mesaj: b.activ ? 'Contul a fost activat.' : 'Contul a fost dezactivat.' });
    },

    tipuri: async (req, res) => {
      const u = await admin(req, res);
      if (!u) return;
      const rows = await all('SELECT code, label_ro, requirement, max_size_mb, active FROM document_types ORDER BY sort_order, code');
      send(res, 200, { tipuri: rows.map((t) => ({ cod: t.code, denumire: t.label_ro, cerinta: t.requirement, maxMb: t.max_size_mb, activ: t.active })) });
    },

    tip: async (req, res, cod, b) => {
      const u = await admin(req, res);
      if (!u) return;
      const maxMb = Number(b.maxMb);
      const e = {};
      if (!CERINTE.includes(b.cerinta)) e.cerinta = 'Selectează o valoare din listă.';
      if (!Number.isInteger(maxMb) || maxMb < 1 || maxMb > MAX_MB) e.maxMb = `Între 1 și ${MAX_MB} MB.`;
      if (typeof b.activ !== 'boolean') e.activ = 'Selectează o valoare din listă.';
      if (Object.keys(e).length) return gresit(res, e);
      const salvat = await tranzactie(db, async (client) => {
        const r = await client.query('UPDATE document_types SET requirement = $1, max_size_mb = $2, active = $3 WHERE code = $4', [b.cerinta, maxMb, b.activ, cod]);
        if (r.rowCount) await jurnal(client, u, 'Regulă modificată', `${cod}: ${b.cerinta}, ${maxMb} MB, ${b.activ ? 'activ' : 'inactiv'}`);
        return r.rowCount;
      });
      if (!salvat) return send(res, 404, { eroare: 'Tipul de document nu există.' });
      send(res, 200, { mesaj: 'Regula a fost salvată.' });
    },

    jurnal: async (req, res) => {
      const u = await admin(req, res);
      if (!u) return;
      const rows = await all('SELECT created_at, actor_email, actor_role, action, target FROM audit_log ORDER BY id DESC LIMIT 200');
      send(res, 200, { jurnal: rows.map((j) => ({ la: j.created_at, cine: j.actor_email, rol: j.actor_role, actiune: j.action, tinta: j.target })) });
    },
  };

  return rutare([
    ['GET', '/api/operator/applications', handlers.dosare],
    ['GET', `/api/operator/applications/${ID}`, handlers.dosar],
    ['POST', `/api/operator/applications/${ID}/status`, handlers.status],
    ['GET', `/api/operator/documents/${ID}`, handlers.document],
    ['GET', '/api/staff/programs', handlers.programe],
    ['POST', '/api/staff/programs', handlers.programNou],
    ['PUT', '/api/staff/programs/([A-Z0-9-]{3,20})', handlers.program],
    ['GET', '/api/admin/users', handlers.conturi],
    ['POST', '/api/admin/users', handlers.contNou],
    ['PUT', `/api/admin/users/${ID}`, handlers.cont],
    ['GET', '/api/admin/document-types', handlers.tipuri],
    ['PUT', '/api/admin/document-types/([a-z_]{2,40})', handlers.tip],
    ['GET', '/api/admin/audit', handlers.jurnal],
  ]);
}
