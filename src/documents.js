// ADMITERE-87 | incarcarea si gestionarea documentelor candidatului
// Reguli si mesaje: ADMITERE-63 sect. 4.3 si ADMITERE-65 sect. 7, 9, 10.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tranzactie } from './db/postgres.js';

export const MAX_MB = 10;
export const MESAJE = {
  format: 'Formatul fișierului nu este acceptat. Folosește PDF, JPG sau PNG.',
  marime: `Fișierul depășește ${MAX_MB} MB.`,
  prea_multe: 'Ai depășit numărul maxim de fișiere pentru acest tip.',
  corupt: 'Fișierul nu poate fi deschis.',
  parola: 'Fișierul este protejat cu parolă.',
  duplicat: 'Ai încărcat deja acest fișier.',
  tip: 'Alege tipul documentului.',
  inexistent: 'Documentul nu există.',
  trimis: 'Documentul este folosit într-o candidatură trimisă.',
  pasi: 'Completează mai întâi datele personale și studiile.',
};
// ADMITERE-63 sect. 4.3, pentru cele doua documente de acolo; restul: „Încarcă ...”
const LIPSA = {
  identity_card: 'Încarcă actul de identitate.',
  bac: 'Încarcă diploma de bacalaureat.',
  transcript: 'Încarcă foaia matricolă.',
  bachelor_diploma: 'Încarcă diploma de licență.',
  foreign_studies_recognition: 'Încarcă actul de recunoaștere a studiilor din străinătate.',
};

// tipul real dupa primii octeti, nu dupa extensie sau ce trimite browserul (ADMITERE-65 D-02)
export function tipReal(buf) {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

// verificare minima de integritate: fisierul trebuie sa aiba si sfarsitul formatului
export function verificaFisier(buf) {
  if (!buf.length) return MESAJE.corupt;
  const mime = tipReal(buf);
  if (!mime) return MESAJE.format;
  const coada = buf.subarray(Math.max(0, buf.length - 1024)).toString('latin1');
  if (mime === 'application/pdf') {
    if (!coada.includes('%%EOF')) return MESAJE.corupt;
    if (buf.includes('/Encrypt')) return MESAJE.parola;
  }
  if (mime === 'image/png' && !buf.includes('IEND')) return MESAJE.corupt;
  if (mime === 'image/jpeg' && !(buf[buf.length - 2] === 0xff && buf[buf.length - 1] === 0xd9)) return MESAJE.corupt;
  return null;
}

// numele afisat: fara cale, fara caractere de control, maxim 255
export function numeCurat(raw) {
  let n = '';
  try { n = decodeURIComponent(raw ?? ''); } catch { n = ''; }
  n = n.split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/\s+/g, ' ').trim();
  return (n || 'document').slice(0, 255);
}

// citeste corpul cererii ca octeti; peste limita nu mai pastram nimic
function citesteFisier(req, max) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers['content-length']) > max) {
      req.resume();
      return reject(Object.assign(new Error('mare'), { mesaj: MESAJE.marime, status: 413 }));
    }
    let size = 0;
    const chunks = [];
    req.on('data', (c) => { size += c.length; if (size <= max) chunks.push(c); });
    req.on('end', () => (size > max ? reject(Object.assign(new Error('mare'), { mesaj: MESAJE.marime, status: 413 })) : resolve(Buffer.concat(chunks))));
    req.on('error', reject);
  });
}

// ce tipuri sunt cerute candidatului; programele vor putea adauga cerinte (ADMITERE-88/89)
function cerut(t, ctx) {
  // ADMITERE-65 sect. 5.2: la master se cere diploma de licenta, nu cea de bacalaureat
  if (t.code === 'bachelor_diploma') return ctx.ciclu === 'Master';
  if (t.alternative_group === 'bac' && ctx.ciclu === 'Master') return false;
  if (t.requirement === 'obligatoriu') return true;
  if (t.code === 'foreign_studies_recognition') return ctx.studiedAbroad;
  return false;
}

export function documentRoutes({ db, send, candidat, pasiIncompleti, dir }) {
  const all = async (sql, p) => (await db.query(sql, p)).rows;
  const one = async (sql, p) => (await db.query(sql, p)).rows[0];
  const tipuri = () => all('SELECT * FROM document_types WHERE active ORDER BY sort_order, code');
  const documente = (userId) => all(
    `SELECT d.id, d.document_type_code, d.status, d.created_at, v.version_no, v.original_name, v.mime_type, v.size_bytes, v.sha256, v.uploaded_at
     FROM documents d JOIN document_versions v ON v.id = d.current_version_id
     WHERE d.owner_id = $1 ORDER BY d.created_at`, [userId]);
  const pasProfil = async (userId) => (await one('SELECT current_step FROM profiles WHERE user_id = $1', [userId]))?.current_step ?? 1;

  const fisier = (nume) => join(dir, nume);
  const salveaza = async (buf) => {
    await mkdir(dir, { recursive: true });
    const nume = randomUUID().replaceAll('-', '');
    await writeFile(fisier(nume), buf, { flag: 'wx' });
    return nume;
  };
  const sterge = (nume) => unlink(fisier(nume)).catch(() => {});

  const deTrimis = (d) => ({
    id: d.id, tip: d.document_type_code, status: d.status, nume: d.original_name, format: d.mime_type,
    marime: d.size_bytes, versiune: d.version_no, incarcatLa: d.uploaded_at,
  });

  // lista de cerinte si ce lipseste (ADMITERE-87 „Verificarea completitudinii”)
  async function situatie(userId, ciclu = 'Licență') {
    const [ts, ds, edu] = await Promise.all([
      tipuri(), documente(userId),
      one('SELECT studied_abroad FROM education WHERE user_id = $1', [userId]),
    ]);
    const ctx = { ciclu, studiedAbroad: Boolean(edu?.studied_abroad) };
    const are = new Set(ds.filter((d) => d.status !== 'Respins').map((d) => d.document_type_code));
    const lipsa = [];
    const vazute = new Set();
    for (const t of ts) {
      if (!cerut(t, ctx)) continue;
      const cheie = t.alternative_group ?? t.code;
      if (vazute.has(cheie)) continue;
      vazute.add(cheie);
      const grup = t.alternative_group ? ts.filter((x) => x.alternative_group === t.alternative_group) : [t];
      if (!grup.some((x) => are.has(x.code))) lipsa.push({ tip: t.code, grup: grup.map((x) => x.code), mesaj: LIPSA[cheie] ?? `Încarcă ${t.label_ro.toLowerCase()}.` });
    }
    return {
      tipuri: ts.map((t) => ({
        cod: t.code, denumire: t.label_ro, categorie: t.category, descriere: t.description, maxFisiere: t.max_files,
        maxMb: t.max_size_mb, cerut: cerut(t, ctx) || ts.some((x) => x.alternative_group && x.alternative_group === t.alternative_group && cerut(x, ctx)),
        grup: t.alternative_group, sensibil: t.is_sensitive,
      })),
      documente: ds.map(deTrimis),
      lipsa,
      complet: lipsa.length === 0,
    };
  }

  // ce mai lipseste pentru un ciclu de studii si documentele care se trimit
  async function dosar(userId, ciclu) {
    const s = await situatie(userId, ciclu);
    const cerute = new Set(s.tipuri.filter((t) => t.cerut).map((t) => t.cod));
    return {
      deCompletat: [...await pasiIncompleti(userId), ...s.lipsa.map((l) => ({ pas: 3, text: l.mesaj, tip: l.tip }))],
      documente: s.documente.filter((d) => cerute.has(d.tip) && d.status !== 'Respins'),
    };
  }

  // verificarile comune pentru incarcare si inlocuire
  async function primeste(req, res, tip) {
    const buf = await citesteFisier(req, tip.max_size_mb * 1024 * 1024);
    const eroare = verificaFisier(buf);
    const mime = tipReal(buf);
    if (eroare || !tip.allowed_formats.includes(mime)) {
      send(res, 400, { eroare: eroare ?? MESAJE.format });
      return null;
    }
    return { buf, mime, sha256: createHash('sha256').update(buf).digest('hex'), nume: numeCurat(req.headers['x-file-name']) };
  }

  async function versiuneNoua(client, documentId, versionNo, f, nume, userId) {
    const v = await client.query(
      `INSERT INTO document_versions (document_id, version_no, storage_path, original_name, mime_type, size_bytes, sha256, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [documentId, versionNo, nume, f.nume, f.mime, f.buf.length, f.sha256, userId]);
    await client.query("UPDATE documents SET current_version_id = $1, status = 'Încărcat' WHERE id = $2", [v.rows[0].id, documentId]);
  }

  // dupa o stergere dosarul trebuie verificat din nou
  const dosarModificat = (userId) => db.query('UPDATE profiles SET is_complete = FALSE WHERE user_id = $1 AND is_complete', [userId]);

  const handlers = {
    lista: async (req, res) => {
      const u = await candidat(req, res);
      if (!u) return;
      send(res, 200, await situatie(u.id));
    },

    incarca: async (req, res) => {
      const u = await candidat(req, res);
      if (!u) return req.resume();
      if (await pasProfil(u.id) < 3) { req.resume(); return send(res, 409, { eroare: MESAJE.pasi }); }
      const tipCod = new URL(req.url, 'http://x').searchParams.get('tip');
      const tip = tipCod && await one('SELECT * FROM document_types WHERE code = $1 AND active', [tipCod]);
      if (!tip) { req.resume(); return send(res, 400, { eroare: MESAJE.tip }); }
      const f = await primeste(req, res, tip);
      if (!f) return;
      const nume = await salveaza(f.buf);
      try {
        const r = await tranzactie(db, async (client) => {
          // blocam documentele de acest tip ale candidatului, ca doua incarcari simultane sa nu treaca de limita
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${u.id}:${tip.code}`]);
          const existente = (await client.query(
            `SELECT v.sha256 FROM documents d JOIN document_versions v ON v.id = d.current_version_id
             WHERE d.owner_id = $1 AND d.document_type_code = $2`, [u.id, tip.code])).rows;
          if (existente.length >= tip.max_files) return { eroare: MESAJE.prea_multe };
          const d = await client.query('INSERT INTO documents (owner_id, document_type_code) VALUES ($1, $2) RETURNING id', [u.id, tip.code]);
          await versiuneNoua(client, d.rows[0].id, 1, f, nume, u.id);
          return { id: d.rows[0].id, duplicat: existente.some((x) => x.sha256 === f.sha256) };
        });
        if (r.eroare) { await sterge(nume); return send(res, 400, { eroare: r.eroare }); }
        send(res, 201, { ...(await situatie(u.id)), id: r.id, ...(r.duplicat ? { avertizare: MESAJE.duplicat } : {}) });
      } catch (err) {
        await sterge(nume);
        throw err;
      }
    },

    // inlocuirea face o versiune noua; fisierul vechi ramane in istoric (ADMITERE-65 D-05)
    inlocuieste: async (req, res, id) => {
      const u = await candidat(req, res);
      if (!u) return req.resume();
      const d = await one(
        `SELECT d.id, t.*, (SELECT max(version_no) FROM document_versions WHERE document_id = d.id) AS ultima
         FROM documents d JOIN document_types t ON t.code = d.document_type_code WHERE d.id = $1 AND d.owner_id = $2`, [id, u.id]);
      if (!d) { req.resume(); return send(res, 404, { eroare: MESAJE.inexistent }); }
      const f = await primeste(req, res, d);
      if (!f) return;
      const nume = await salveaza(f.buf);
      try {
        await tranzactie(db, (client) => versiuneNoua(client, d.id, d.ultima + 1, f, nume, u.id));
      } catch (err) {
        await sterge(nume);
        throw err;
      }
      send(res, 200, { ...(await situatie(u.id)), id: d.id });
    },

    sterge: async (req, res, id) => {
      const u = await candidat(req, res);
      if (!u) return;
      const fisiere = (await db.query(
        `SELECT v.storage_path FROM document_versions v JOIN documents d ON d.id = v.document_id WHERE d.id = $1 AND d.owner_id = $2`,
        [id, u.id])).rows;
      let r;
      try {
        r = await db.query('DELETE FROM documents WHERE id = $1 AND owner_id = $2', [id, u.id]);
      } catch (err) {
        // legatura din application_documents nu lasa stergerea
        if (err.code === '23503') return send(res, 409, { eroare: MESAJE.trimis });
        throw err;
      }
      if (!r.rowCount) return send(res, 404, { eroare: MESAJE.inexistent });
      await Promise.all(fisiere.map((f) => sterge(f.storage_path)));
      await dosarModificat(u.id);
      send(res, 200, await situatie(u.id));
    },

    // doar proprietarul isi vede fisierul; altcuiva ii raspundem ca documentul nu exista
    vezi: async (req, res, id) => {
      const u = await candidat(req, res);
      if (!u) return;
      const v = await one(
        `SELECT v.storage_path, v.mime_type, v.original_name FROM documents d JOIN document_versions v ON v.id = d.current_version_id
         WHERE d.id = $1 AND d.owner_id = $2`, [id, u.id]);
      if (!v) return send(res, 404, { eroare: MESAJE.inexistent });
      const buf = await readFile(fisier(v.storage_path));
      res.writeHead(200, {
        'Content-Type': v.mime_type,
        'Content-Length': buf.length,
        'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(v.original_name)}`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      });
      res.end(buf);
    },

    // butonul „Verifică dosarul de bază” (ADMITERE-63 sect. 4.3)
    verifica: async (req, res) => {
      const u = await candidat(req, res);
      if (!u) return;
      const { deCompletat } = await dosar(u.id);
      if (deCompletat.length) return send(res, 400, { eroare: 'Mai ai de completat:', deCompletat });
      await db.query('UPDATE profiles SET is_complete = TRUE WHERE user_id = $1', [u.id]);
      send(res, 200, { complet: true, mesaj: 'Dosarul de bază este complet.' });
    },
  };

  const ID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
  const rute = [
    ['GET', /^\/api\/documents$/, handlers.lista],
    ['POST', /^\/api\/documents$/, handlers.incarca, true],
    ['POST', /^\/api\/documents\/verifica$/, handlers.verifica],
    ['PUT', new RegExp(`^/api/documents/${ID}$`), handlers.inlocuieste, true],
    ['DELETE', new RegExp(`^/api/documents/${ID}$`), handlers.sterge],
    ['GET', new RegExp(`^/api/documents/${ID}/fisier$`), handlers.vezi],
  ];
  // raw = corpul cererii e chiar fisierul, nu JSON
  const ruta = (method, path) => {
    for (const [m, re, handler, raw] of rute) {
      const match = m === method && re.exec(path);
      if (match) return { handler: (req, res, body) => handler(req, res, match[1], body), raw: Boolean(raw) };
    }
  };
  return { ruta, dosar };
}
