import http from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { createPool, getProfileByUserId, tranzactie } from './src/db/postgres.js';
import { ProfilCandidat, FIELDS, dataCorecta } from './src/models/ProfilCandidat.js';
import { Educatie, NIVELURI } from './src/models/Educatie.js';
import { documentRoutes } from './src/documents.js';
import { applicationRoutes } from './src/applications.js';
import { staffRoutes } from './src/staff.js';

const PAGINI = {
  '/': readFileSync(new URL('./public/acasa.html', import.meta.url)),
  '/cont': readFileSync(new URL('./public/index.html', import.meta.url)),
};
const OG = readFileSync(new URL('./public/og.png', import.meta.url));
// iconitele, imaginile si fontul din Figma, folosite de /cont
const TIPURI = { svg: 'image/svg+xml', webp: 'image/webp', woff2: 'font/woff2' };
const FIGMA = new Map(readdirSync(new URL('./public/figma/', import.meta.url)).filter((f) => TIPURI[f.split('.').pop()])
  .map((f) => [`/figma/${f}`, [TIPURI[f.split('.').pop()], readFileSync(new URL(`./public/figma/${f}`, import.meta.url))]]));
const SCHEMA = ['001_initial_schema.sql', '002_documents.sql', '003_applications.sql', '004_staff.sql', '005_figma.sql']
  .map((f) => readFileSync(new URL(`./sql/${f}`, import.meta.url), 'utf8')).join('\n');
// fisierele incarcate stau aici, nu in public/ si nu pe GitHub
const DOCUMENTS_DIR = process.env.DOCUMENTS_DIR || fileURLToPath(new URL('./storage/documents/', import.meta.url));

export async function openDb(connectionString) {
  const db = createPool(connectionString);
  await db.query(SCHEMA);
  await seedDemo(db);
  return db;
}

export const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'demo1234';
const DEMO = [['ana@exemplu.demo', 'candidate'], ['operator@aurora.demo', 'operator'], ['admin@aurora.demo', 'admin']];
// universitate fictiva, din prototip
export const AURORA = ['Universitatea Aurora', 'Facultatea de Informatică'];
async function seedDemo(db) {
  for (const [email, role] of DEMO) {
    await db.query(
      'INSERT INTO users (email, password_hash, email_verified, role) VALUES ($1, $2, TRUE, $3) ON CONFLICT DO NOTHING',
      [email, hashPassword(DEMO_PASSWORD), role],
    );
  }
  await db.query("UPDATE users SET university = $1, faculty = $2 WHERE email = 'operator@aurora.demo' AND university IS NULL", AURORA);
}

function hashPassword(password) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(password, salt, 64).toString('hex')}`;
}
export function verifyPassword(password, stored) {
  const [, salt, hash] = stored.split('$');
  return timingSafeEqual(scryptSync(password, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v) => (typeof v === 'string' ? v.trim() : '');

function checkEmail(email) {
  if (!email) return 'Introdu adresa de e-mail.';
  if (!EMAIL.test(email) || email.length > 254) return 'Adresa de e-mail nu este validă.';
}

// regulile pentru o parola noua: la cont nou si la schimbarea parolei
function checkParola(b) {
  const e = {};
  if (!b.parola) e.parola = 'Introdu o parolă.';
  else if (typeof b.parola !== 'string' || b.parola.length < 8 || b.parola.length > 200 || !/\p{L}/u.test(b.parola) || !/\d/.test(b.parola))
    e.parola = 'Parola trebuie să aibă cel puțin 8 caractere, o literă și o cifră.';
  if (!b.confirmare) e.confirmare = 'Confirmă parola.';
  else if (b.confirmare !== b.parola) e.confirmare = 'Parolele nu coincid.';
  return e;
}

function checkRegister(b) {
  const e = checkParola(b);
  const email = str(b.email).toLowerCase();
  const m = checkEmail(email);
  if (m) e.email = m;
  if (b.termeni !== true) e.termeni = 'Trebuie să accepți Termenii și Politica de confidențialitate.';
  return [email, e];
}

function checkLogin(b) {
  const e = {};
  const email = str(b.email).toLowerCase();
  const m = checkEmail(email);
  if (m) e.email = m;
  if (!b.parola || typeof b.parola !== 'string') e.parola = 'Introdu parola.';
  return [email, e];
}

const NUME = /^\p{L}[\p{L} -]*\p{L}$/u;
const TARI = new Intl.DisplayNames(['ro'], { type: 'region' });
// coduri de tara din 2 litere pe care Node le recunoaste (fara regiuni ca UE sau "necunoscut")
const isTara = (c) => /^[A-Z]{2}$/.test(c) && !['EU', 'EZ', 'UN', 'ZZ', 'QO'].includes(c) && TARI.of(c) !== c;
export const PROFILURI = ['Matematică-informatică', 'Științe ale naturii', 'Filologie', 'Științe sociale', 'Tehnologic', 'Vocațional', 'Altul'];
export const SITUATII_BAC = ['Promovat', 'Nepromovat', 'În curs'];

function varsta(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const azi = new Date();
  return azi.getFullYear() - y - (azi.getMonth() + 1 < m || (azi.getMonth() + 1 === m && azi.getDate() < d) ? 1 : 0);
}

const dinFormularPersonal = (b) => ProfilCandidat.dinFormular({
  ...b,
  citizenship: typeof b.citizenship === 'string' ? b.citizenship.toUpperCase() : b.citizenship,
  idSeries: typeof b.idSeries === 'string' ? b.idSeries.toUpperCase() : b.idSeries,
  phone: typeof b.phone === 'string' ? b.phone.replace(/\s/g, '') : b.phone,
});

function checkDatePersonale(p, complet) {
  const e = {};
  const lipsa = (camp, mesaj) => { if (p[camp] == null && complet) e[camp] = mesaj; return p[camp] == null; };
  if (!lipsa('lastName', 'Introdu numele.') && (p.lastName.length < 2 || p.lastName.length > 50 || !NUME.test(p.lastName)))
    e.lastName = 'Numele conține caractere nepermise.';
  if (!lipsa('firstName', 'Introdu prenumele.') && (p.firstName.length < 2 || p.firstName.length > 50 || !NUME.test(p.firstName)))
    e.firstName = 'Prenumele conține caractere nepermise.';
  if (!lipsa('birthDate', 'Selectează data nașterii.')) {
    if (new ProfilCandidat({ birthDate: p.birthDate }).valideaza().length) e.birthDate = 'Data nașterii nu este validă.';
    else if (varsta(p.birthDate) < 16 || varsta(p.birthDate) > 100) e.birthDate = 'Vârsta trebuie să fie între 16 și 100 de ani.';
  }
  if (!lipsa('citizenship', 'Selectează cetățenia.') && !isTara(p.citizenship)) e.citizenship = 'Selectează o valoare din listă.';
  if (!lipsa('phone', 'Introdu numărul de telefon.') && !/^\+\d{9,15}$/.test(p.phone)) e.phone = 'Numărul de telefon nu este valid.';
  // doar forma, nu si cifra de control: in demo se folosesc CNP-uri fictive
  if (p.cnp != null && !/^[1-9]\d{12}$/.test(p.cnp)) e.cnp = 'CNP-ul trebuie să aibă 13 cifre.';
  if (p.idSeries != null && !/^(?=.*\d)[A-Z0-9][A-Z0-9 ]{3,18}[A-Z0-9]$/.test(p.idSeries)) e.idSeries = 'Seria și numărul nu sunt valide.';
  if (p.idIssuer != null && (p.idIssuer.length < 2 || p.idIssuer.length > 100)) e.idIssuer = 'Autoritatea emitentă nu este validă.';
  if (p.idExpiry != null && !dataCorecta(p.idExpiry)) e.idExpiry = 'Data expirării nu este validă.';
  if (p.addressCounty != null && (p.addressCounty.length < 2 || p.addressCounty.length > 50)) e.addressCounty = 'Județul nu este valid.';
  if (complet && (p.addressLocality || p.addressStreet || p.addressCounty)) {
    if (!p.addressLocality) e.addressLocality = 'Completează localitatea.';
    if (!p.addressStreet) e.addressStreet = 'Completează strada și numărul.';
  }
  return e;
}

// „Creare cont” cere si numele, telefonul si CNP-ul; un client care nu trimite deloc campurile le completeaza in profil
const CAMPURI_CONT = ['lastName', 'firstName', 'phone', 'cnp'];
function checkProfilCont(b) {
  const p = dinFormularPersonal(Object.fromEntries(CAMPURI_CONT.map((k) => [k, b[k]])));
  if (CAMPURI_CONT.every((k) => b[k] === undefined)) return [p, {}];
  const e = checkDatePersonale(p, true);
  if (p.cnp == null) e.cnp = 'Introdu CNP-ul.';
  return [p, Object.fromEntries(CAMPURI_CONT.filter((k) => e[k]).map((k) => [k, e[k]]))];
}

function checkStudii(s, complet) {
  const e = {};
  const lipsa = (camp, mesaj) => { if (s[camp] == null && complet) e[camp] = mesaj; return s[camp] == null; };
  // tara, profilul si situatia nu se mai cer; la salvare primesc valorile implicite
  if (s.studyCountry != null && !isTara(s.studyCountry)) e.studyCountry = 'Selectează o valoare din listă.';
  if (!lipsa('highSchool', 'Selectează liceul sau colegiul.') && (s.highSchool.length < 2 || s.highSchool.length > 150))
    e.highSchool = 'Denumirea nu este validă.';
  const anGresit = (an) => !Number.isInteger(an) || an < 1990 || an > new Date().getFullYear() + 1;
  if (!lipsa('graduationYear', 'Selectează anul absolvirii.') && anGresit(s.graduationYear))
    e.graduationYear = 'Anul absolvirii nu este valid.';
  if (s.track != null && !PROFILURI.includes(s.track)) e.track = 'Selectează o valoare din listă.';
  if (s.bacStatus != null && !SITUATII_BAC.includes(s.bacStatus)) e.bacStatus = 'Selectează o valoare din listă.';
  if (s.bacAverage == null) { if (complet && (s.bacStatus ?? 'Promovat') === 'Promovat') e.bacAverage = 'Introdu media generală.'; }
  else if (new Educatie({ bacAverage: s.bacAverage }).valideaza().length) e.bacAverage = 'Media trebuie să fie între 6,00 și 10,00.';
  for (const n of NIVELURI) {
    const v = s.niveluri?.[n];
    if (!v) continue;
    if (v.institutie == null ? complet : v.institutie.length < 2 || v.institutie.length > 150) e[`${n}.institutie`] = v.institutie ? 'Denumirea nu este validă.' : 'Introdu instituția.';
    if (v.an != null && anGresit(v.an)) e[`${n}.an`] = 'Anul absolvirii nu este valid.';
    if (v.medie != null && !(v.medie >= 5 && v.medie <= 10 && Number(v.medie.toFixed(2)) === v.medie)) e[`${n}.medie`] = 'Media trebuie să fie între 5,00 și 10,00.';
  }
  return e;
}

const CATEGORII = ['orfan', 'familie_numeroasa', 'rom', 'dizabilitate', 'copil_dizabilitate'];
function checkSocial({ declarat = null, categorii = [] }, complet) {
  const e = {};
  if (declarat === null ? complet : typeof declarat !== 'boolean') e.declarat = 'Alege dacă te încadrezi într-o categorie specială.';
  if (!Array.isArray(categorii) || categorii.some((c) => !CATEGORII.includes(c))) e.categorii = 'Selectează o valoare din listă.';
  else if (declarat === true && !categorii.length) e.categorii = 'Alege cel puțin o categorie.';
  // fara declaratie nu pastram categorii
  return [{ social_declared: declarat, social_categories: declarat === true ? [...new Set(categorii)] : [] }, e];
}

const SESSION_DAYS = 7;
const MAX_TRIES = 5;
const LOCK_MINUTES = 15;
const MAX_BODY = 10_000;
const SECURE = process.env.NODE_ENV === 'production' ? '; Secure' : '';
const cookie = (token, maxAge) =>
  `sid=${token}; HttpOnly; SameSite=Lax; Path=/${maxAge == null ? '' : `; Max-Age=${maxAge}`}${SECURE}`;
// no-store: dupa logout, Back nu mai arata pagina din cache
const NO_CACHE = { 'Cache-Control': 'no-store' };

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...NO_CACHE, ...headers });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    // daca e prea mare nu mai pastram nimic, dar citim pana la capat ca sa putem raspunde
    req.on('data', (c) => {
      size += c.length;
      if (size <= MAX_BODY) chunks.push(c);
    });
    req.on('end', () => {
      if (size > MAX_BODY) return reject(Object.assign(new Error('prea mare'), { status: 413 }));
      try { resolve(JSON.parse(Buffer.concat(chunks).toString() || '{}')); }
      catch { reject(Object.assign(new Error('json'), { status: 400 })); }
    });
  });
}

// hash fals, ca un e-mail inexistent sa dureze cat unul existent
const DUMMY_HASH = hashPassword('nu-exista-1');

export function createApp(db, { documentsDir = DOCUMENTS_DIR, doarVizualizare = process.env.DOAR_VIZUALIZARE === '1' } = {}) {
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const q = {
    userByEmail: (email) => one('SELECT id, password_hash, role, failed_logins, locked_until, active FROM users WHERE lower(email) = $1', [email]),
    setFails: (n, until, id) => db.query('UPDATE users SET failed_logins = $1, locked_until = $2 WHERE id = $3', [n, until, id]),
    // contul si profilul se creeaza impreuna
    insertUser: (email, hash, p) => db.query(
      `WITH u AS (INSERT INTO users (email, password_hash, email_verified, role) VALUES ($1, $2, TRUE, 'candidate') RETURNING id)
       INSERT INTO profiles (user_id, last_name, first_name, phone, cnp) SELECT id, $3, $4, $5, $6 FROM u`,
      [email, hash, p.lastName, p.firstName, p.phone, p.cnp]),
    insertSession: (token, userId, expires) => db.query('INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, $3)', [token, userId, expires]),
    deleteSession: (token) => db.query('DELETE FROM sessions WHERE token = $1', [token]),
    sessionUser: (token, now) => one('SELECT u.id, u.email, u.role, u.university, u.faculty FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = $1 AND s.expires_at > $2 AND u.active', [token, now]),
  };

  const tokenOf = (req) => /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie ?? '')?.[1];
  const currentUser = async (req) => {
    const t = tokenOf(req);
    return t ? q.sessionUser(t, Date.now()) : undefined;
  };
  const startSession = async (userId, remember) => {
    const token = randomBytes(32).toString('hex');
    await q.insertSession(token, userId, Date.now() + SESSION_DAYS * 864e5);
    return { 'Set-Cookie': cookie(token, remember ? SESSION_DAYS * 86400 : undefined) };
  };

  // id-ul vine din sesiune, nu din cerere
  const cuRol = (...roluri) => async (req, res) => {
    const u = await currentUser(req);
    if (!u) return send(res, 401, { eroare: 'Trebuie să te autentifici.' });
    if (!roluri.includes(u.role)) return send(res, 403, { eroare: 'Acces interzis.' });
    return u;
  };
  const candidat = cuRol('candidate');
  // coloanele vin din modele (lista fixa), nu din cerere
  const upsert = (table, row, extraSet = '') => {
    const cols = Object.keys(row);
    // pasul nu da inapoi, se schimba doar prin extraSet
    const set = cols.filter((c) => c !== 'user_id' && c !== 'current_step').map((c) => `${c} = EXCLUDED.${c}`).join(', ');
    return db.query(
      `INSERT INTO ${table} (${cols}) VALUES (${cols.map((_, i) => `$${i + 1}`)}) ON CONFLICT (user_id) DO UPDATE SET ${set}${extraSet}`,
      Object.values(row),
    );
  };
  const salvat = (res, pas, complet) =>
    send(res, 200, complet ? { pas } : { pas, mesaj: 'Datele au fost salvate. Poți continua mai târziu.' });
  const gresit = (res, erori) => send(res, 400, { eroare: 'Corectează câmpurile marcate.', erori });
  // ADMITERE-53: profilul nu se mai schimba dupa depunere
  const depus = async (userId) => Boolean(await one("SELECT 1 FROM applications WHERE candidate_id = $1 AND status <> 'Ciornă' LIMIT 1", [userId]));
  // parola corecta a unui cont existent; greselile se numara, iar dupa MAX_TRIES contul asteapta LOCK_MINUTES
  const incearcaParola = async (u, parola) => {
    const now = Date.now();
    // BIGINT vine din pg ca text
    if (u && Number(u.locked_until) > now) return 'blocat';
    if (verifyPassword(parola, u?.password_hash ?? DUMMY_HASH) && u) return 'corecta';
    if (!u) return 'gresita';
    const n = u.failed_logins + 1;
    const gata = n >= MAX_TRIES;
    await q.setFails(gata ? 0 : n, gata ? now + LOCK_MINUTES * 60_000 : 0, u.id);
    return gata ? 'blocat' : 'gresita';
  };
  const preaMulte = (res) => send(res, 429, { eroare: `Prea multe încercări. Încearcă din nou peste ${LOCK_MINUTES} minute.` });
  const blocat = (res) => send(res, 409, { eroare: 'Profilul nu mai poate fi modificat după trimiterea unei candidaturi.' });

  // current_step nu da inapoi, asa ca pasii 1 si 2 se verifica pe datele salvate
  const pasiIncompleti = async (userId) => {
    const row = await getProfileByUserId(db, userId) ?? {};
    const pasi = [];
    if (Object.keys(checkDatePersonale(ProfilCandidat.dinBazaDeDate(row), true)).length) pasi.push({ pas: 1, text: 'Datele personale' });
    if (Object.keys(checkStudii(Educatie.dinBazaDeDate(row), true)).length) pasi.push({ pas: 2, text: 'Studiile' });
    return pasi;
  };

  const { ruta: documente, dosar, trimiteFisier } = documentRoutes({ db, send, candidat, pasiIncompleti, dir: documentsDir });
  const candidaturi = applicationRoutes({ db, send, candidat, dosar });
  const staff = staffRoutes({ db, send, cuRol, trimiteFisier, verificaCont: checkRegister, hashPassword, doarVizualizare });

  const routes = {
    'GET /api/profile': async (req, res) => {
      const u = await candidat(req, res);
      if (!u) return;
      const row = await getProfileByUserId(db, u.id);
      const p = row ? ProfilCandidat.dinBazaDeDate(row) : {};
      const s = row ? Educatie.dinBazaDeDate(row) : {};
      send(res, 200, {
        pas: p.currentStep ?? 1,
        complet: p.isComplete ?? false,
        blocat: await depus(u.id),
        email: u.email,
        datePersonale: Object.fromEntries(FIELDS.map((k) => [k, p[k] ?? null])),
        studii: {
          ...Object.fromEntries(['studyCountry', 'highSchool', 'graduationYear', 'track', 'bacStatus', 'bacAverage'].map((k) => [k, s[k] ?? null])),
          studiedAbroad: s.studiedAbroad ?? false,
          niveluri: s.niveluri ?? Object.fromEntries(NIVELURI.map((n) => [n, null])),
        },
        social: { declarat: row?.social_declared ?? null, categorii: row?.social_categories ?? [] },
      });
    },
    'PUT /api/profile/date-personale': async (req, res, b) => {
      const u = await candidat(req, res);
      if (!u) return;
      if (await depus(u.id)) return blocat(res);
      const p = dinFormularPersonal(b);
      const complet = b.continua === true;
      const e = checkDatePersonale(p, complet);
      // doar la salvare: un act care expira mai tarziu nu blocheaza dosarul deja completat
      if (p.idExpiry && !e.idExpiry && p.idExpiry < new Date().toISOString().slice(0, 10)) e.idExpiry = 'Actul de identitate este expirat.';
      if (Object.keys(e).length) return gresit(res, e);
      if (p.valideaza().length) return send(res, 400, { eroare: 'Cerere invalidă.' });
      await upsert('profiles', { ...p.catreBazaDeDate(u.id), is_complete: false, current_step: complet ? 2 : 1 },
        ', current_step = GREATEST(profiles.current_step, EXCLUDED.current_step)');
      const { current_step: pas } = (await db.query('SELECT current_step FROM profiles WHERE user_id = $1', [u.id])).rows[0];
      salvat(res, pas, complet);
    },
    'PUT /api/profile/studii': async (req, res, b) => {
      const u = await candidat(req, res);
      if (!u) return;
      if (await depus(u.id)) return blocat(res);
      const prof = (await db.query('SELECT current_step FROM profiles WHERE user_id = $1', [u.id])).rows[0];
      if (!prof || prof.current_step < 2) return send(res, 409, { eroare: 'Completează mai întâi datele personale.' });
      const s = Educatie.dinFormular({
        ...b,
        track: b.track || 'Altul', bacStatus: b.bacStatus || 'Promovat',
        studyCountry: typeof b.studyCountry === 'string' && b.studyCountry ? b.studyCountry.toUpperCase() : 'RO',
      });
      const complet = b.continua === true;
      const e = checkStudii(s, complet);
      if (Object.keys(e).length) return gresit(res, e);
      if (s.valideaza().length) return send(res, 400, { eroare: 'Cerere invalidă.' });
      await upsert('education', s.catreBazaDeDate(u.id));
      await db.query('UPDATE profiles SET is_complete = FALSE WHERE user_id = $1', [u.id]);
      let pas = prof.current_step;
      if (complet) pas = (await db.query('UPDATE profiles SET current_step = GREATEST(current_step, 3) WHERE user_id = $1 RETURNING current_step', [u.id])).rows[0].current_step;
      salvat(res, pas, complet);
    },
    // nu schimba pasul si nu cere altceva completat: situatia sociala nu blocheaza dosarul
    'PUT /api/profile/social': async (req, res, b) => {
      const u = await candidat(req, res);
      if (!u) return;
      if (await depus(u.id)) return blocat(res);
      const complet = b.continua === true;
      const [social, e] = checkSocial(b, complet);
      if (Object.keys(e).length) return gresit(res, e);
      await upsert('profiles', { user_id: u.id, ...social });
      const { current_step: pas } = await one('SELECT current_step FROM profiles WHERE user_id = $1', [u.id]);
      salvat(res, pas, complet);
    },
    // confirmarea pe e-mail e simulata in demo
    'POST /api/register': async (req, res, b) => {
      const [email, e] = checkRegister(b);
      const [p, erori] = checkProfilCont(b);
      Object.assign(e, erori);
      if (!e.email && await q.userByEmail(email)) e.email = 'Există deja un cont cu această adresă.';
      if (Object.keys(e).length) return send(res, 400, { erori: e });
      if (p.valideaza().length) return send(res, 400, { eroare: 'Cerere invalidă.' });
      try {
        await q.insertUser(email, hashPassword(b.parola), p);
      } catch (err) {
        if (err.code === '23505') return send(res, 400, { erori: { email: 'Există deja un cont cu această adresă.' } });
        throw err;
      }
      send(res, 201, { ok: true });
    },
    'POST /api/login': async (req, res, b) => {
      const [email, e] = checkLogin(b);
      if (Object.keys(e).length) return send(res, 400, { erori: e });
      const u = await q.userByEmail(email);
      const r = await incearcaParola(u, b.parola);
      if (r === 'blocat') return preaMulte(res);
      if (r === 'gresita') return send(res, 401, { eroare: 'E-mailul sau parola sunt incorecte.' });
      if (!u.active) return send(res, 403, { eroare: 'Contul este dezactivat.' });
      await q.setFails(0, 0, u.id);
      send(res, 200, { rol: u.role }, await startSession(u.id, b.remember !== false));
    },
    'POST /api/password': async (req, res, b) => {
      const u = await cuRol('candidate', 'operator', 'admin')(req, res);
      if (!u) return;
      const e = checkParola(b);
      if (!b.parolaVeche || typeof b.parolaVeche !== 'string') e.parolaVeche = 'Introdu parola actuală.';
      if (Object.keys(e).length) return gresit(res, e);
      const r = await incearcaParola(await q.userByEmail(u.email.toLowerCase()), b.parolaVeche);
      if (r === 'blocat') return preaMulte(res);
      if (r === 'gresita') return gresit(res, { parolaVeche: 'Parola actuală este incorectă.' });
      await tranzactie(db, async (client) => {
        await client.query('UPDATE users SET password_hash = $1, failed_logins = 0, locked_until = 0 WHERE id = $2', [hashPassword(b.parola), u.id]);
        await client.query('DELETE FROM sessions WHERE user_id = $1 AND token <> $2', [u.id, tokenOf(req)]);
      });
      send(res, 200, { mesaj: 'Parola a fost schimbată.' });
    },
    'POST /api/logout': async (req, res) => {
      const t = tokenOf(req);
      if (t) await q.deleteSession(t);
      send(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
    },
    'GET /api/me': async (req, res) => {
      const u = await currentUser(req);
      if (!u) return send(res, 401, { eroare: 'Trebuie să te autentifici.', doarVizualizare: doarVizualizare || undefined });
      send(res, 200, { email: u.email, rol: u.role, doarVizualizare: doarVizualizare || undefined });
    },
  };

  return async (req, res) => {
    let path;
    try { path = new URL(req.url, 'http://x').pathname; }
    catch { return send(res, 400, { eroare: 'Cerere invalidă.' }); }
    if (req.method === 'GET' && Object.hasOwn(PAGINI, path)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...NO_CACHE });
      return res.end(PAGINI[path]);
    }
    // imaginea care apare cand trimiti linkul
    if (req.method === 'GET' && path === '/og.png') {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      return res.end(OG);
    }
    if (req.method === 'GET' && FIGMA.has(path)) {
      const [tip, fisier] = FIGMA.get(path);
      res.writeHead(200, { 'Content-Type': tip, 'Cache-Control': 'public, max-age=86400' });
      return res.end(fisier);
    }
    const doc = documente(req.method, path) ?? candidaturi(req.method, path) ?? staff(req.method, path);
    const handler = doc?.handler ?? routes[`${req.method} ${path}`];
    if (!handler) return send(res, 404, { eroare: 'Pagina nu există.' });
    if (doarVizualizare && req.method !== 'GET' && !['/api/login', '/api/logout'].includes(path))
      return send(res, 403, { eroare: 'Site demonstrativ: datele se pot doar vedea, nu și modifica.' });
    try {
      let body = {};
      if (req.method !== 'GET') {
        // fara Origin (curl, teste) trece; browserele il trimit mereu la POST
        // pe VPS nginx trebuie sa pastreze Host (proxy_set_header Host $host)
        const origin = req.headers.origin;
        if (origin && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`) return send(res, 403, { eroare: 'Cerere invalidă.' });
        // la documente corpul e fisierul; antetul X-File-Name nu poate fi trimis de pe alt site fara permisiune (CORS)
        if (doc?.raw) {
          if (req.headers['x-file-name'] == null) return send(res, 400, { eroare: 'Cerere invalidă.' });
          return await handler(req, res);
        }
        if (!req.headers['content-type']?.startsWith('application/json')) return send(res, 415, { eroare: 'Cerere invalidă.' });
        body = await readJson(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, { eroare: 'Cerere invalidă.' });
      }
      await handler(req, res, body);
    } catch (err) {
      if (err.status) return send(res, err.status, { eroare: err.mesaj ?? 'Cerere invalidă.' });
      // doar codul erorii, fara date din cerere
      console.error('eroare server', err.code ?? err.name);
      send(res, 500, { eroare: 'A apărut o eroare. Încearcă din nou.' });
    }
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '127.0.0.1';
  const db = await openDb();
  http.createServer(createApp(db)).listen(port, host, () => console.log(`RoAdmitere pornit: http://localhost:${port}`));
}
