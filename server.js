import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { createPool } from './src/db/postgres.js';

const INDEX = readFileSync(new URL('./public/index.html', import.meta.url));
const SCHEMA = readFileSync(new URL('./sql/001_initial_schema.sql', import.meta.url), 'utf8');

// baza de date PostgreSQL (ADMITERE-48): la pornire se creeaza tabelele si conturile demo daca lipsesc,
// ca proiectul sa porneasca cu o singura comanda (ADMITERE-20 M12)
export async function openDb(connectionString) {
  const db = createPool(connectionString);
  await db.query(SCHEMA);
  await seedDemo(db);
  return db;
}

// conturile demo din ADMITERE-63 (Candidat, Operator Aurora, Administrator Aurora)
export const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'demo1234';
const DEMO = [['ana@exemplu.demo', 'candidate'], ['operator@aurora.demo', 'operator'], ['admin@aurora.demo', 'admin']];
async function seedDemo(db) {
  for (const [email, role] of DEMO) {
    await db.query(
      'INSERT INTO users (email, password_hash, email_verified, role) VALUES ($1, $2, TRUE, $3) ON CONFLICT DO NOTHING',
      [email, hashPassword(DEMO_PASSWORD), role],
    );
  }
}

// parole (scrypt cu salt, nu se salveaza niciodata in clar)
function hashPassword(password) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(password, salt, 64).toString('hex')}`;
}
export function verifyPassword(password, stored) {
  const [, salt, hash] = stored.split('$');
  return timingSafeEqual(scryptSync(password, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}

// validare, mesajele sunt cele din ADMITERE-63
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v) => (typeof v === 'string' ? v.trim() : '');

function checkEmail(email) {
  if (!email) return 'Introdu adresa de e-mail.';
  if (!EMAIL.test(email) || email.length > 254) return 'Adresa de e-mail nu este validă.';
}

function checkRegister(b) {
  const e = {};
  const email = str(b.email).toLowerCase();
  const m = checkEmail(email);
  if (m) e.email = m;
  if (!b.parola) e.parola = 'Introdu o parolă.';
  else if (typeof b.parola !== 'string' || b.parola.length < 8 || b.parola.length > 200 || !/\p{L}/u.test(b.parola) || !/\d/.test(b.parola))
    e.parola = 'Parola trebuie să aibă cel puțin 8 caractere, o literă și o cifră.';
  if (!b.confirmare) e.confirmare = 'Confirmă parola.';
  else if (b.confirmare !== b.parola) e.confirmare = 'Parolele nu coincid.';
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

// http
const SESSION_DAYS = 7;
const MAX_TRIES = 5;
const LOCK_MINUTES = 15;
const MAX_BODY = 10_000;
// pe VPS site-ul merge pe https, acolo cookie-ul primeste si Secure (NODE_ENV=production)
const SECURE = process.env.NODE_ENV === 'production' ? '; Secure' : '';
const cookie = (token, maxAge) => `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${SECURE}`;
// no-store ca dupa logout butonul Back sa nu mai arate pagina din cache (ADMITERE-81 TC-06)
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

export function createApp(db) {
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const q = {
    userByEmail: (email) => one('SELECT id, password_hash, role, failed_logins, locked_until FROM users WHERE lower(email) = $1', [email]),
    setFails: (n, until, id) => db.query('UPDATE users SET failed_logins = $1, locked_until = $2 WHERE id = $3', [n, until, id]),
    // rolul nu vine din cerere, orice cont nou e candidat
    insertUser: (email, hash) => db.query("INSERT INTO users (email, password_hash, email_verified, role) VALUES ($1, $2, TRUE, 'candidate')", [email, hash]),
    insertSession: (token, userId, expires) => db.query('INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, $3)', [token, userId, expires]),
    deleteSession: (token) => db.query('DELETE FROM sessions WHERE token = $1', [token]),
    sessionUser: (token, now) => one('SELECT u.id, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = $1 AND s.expires_at > $2', [token, now]),
  };

  // sesiunea e un token random in cookie HttpOnly, salvat in baza de date
  const tokenOf = (req) => /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie ?? '')?.[1];
  const currentUser = async (req) => {
    const t = tokenOf(req);
    return t ? q.sessionUser(t, Date.now()) : undefined;
  };
  const startSession = async (userId) => {
    const token = randomBytes(32).toString('hex');
    await q.insertSession(token, userId, Date.now() + SESSION_DAYS * 864e5);
    return { 'Set-Cookie': cookie(token, SESSION_DAYS * 86400) };
  };

  const routes = {
    // confirmarea pe e-mail e simulata in demo (ADMITERE-20), contul e confirmat direct
    'POST /api/register': async (req, res, b) => {
      const [email, e] = checkRegister(b);
      if (!e.email && await q.userByEmail(email)) e.email = 'Există deja un cont cu această adresă.';
      if (Object.keys(e).length) return send(res, 400, { erori: e });
      try {
        await q.insertUser(email, hashPassword(b.parola));
      } catch (err) {
        // doua cereri simultane cu acelasi e-mail: indexul unic o opreste pe a doua
        if (err.code === '23505') return send(res, 400, { erori: { email: 'Există deja un cont cu această adresă.' } });
        throw err;
      }
      send(res, 201, { ok: true });
    },
    'POST /api/login': async (req, res, b) => {
      const [email, e] = checkLogin(b);
      if (Object.keys(e).length) return send(res, 400, { erori: e });
      const u = await q.userByEmail(email);
      const now = Date.now();
      const locked = { eroare: `Prea multe încercări. Încearcă din nou peste ${LOCK_MINUTES} minute.` };
      // BIGINT vine din pg ca text
      if (u && Number(u.locked_until) > now) return send(res, 429, locked);
      if (!verifyPassword(b.parola, u?.password_hash ?? DUMMY_HASH) || !u) {
        // dupa 5 greseli la rand contul se blocheaza 15 minute (ADMITERE-63)
        if (u) {
          const n = u.failed_logins + 1;
          if (n >= MAX_TRIES) { await q.setFails(0, now + LOCK_MINUTES * 60_000, u.id); return send(res, 429, locked); }
          await q.setFails(n, 0, u.id);
        }
        return send(res, 401, { eroare: 'E-mailul sau parola sunt incorecte.' });
      }
      await q.setFails(0, 0, u.id);
      send(res, 200, { rol: u.role }, await startSession(u.id));
    },
    'POST /api/logout': async (req, res) => {
      const t = tokenOf(req);
      if (t) await q.deleteSession(t);
      send(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
    },
    // cine e logat, de aici interfata stie ce sa arate
    'GET /api/me': async (req, res) => {
      const u = await currentUser(req);
      if (!u) return send(res, 401, { eroare: 'Trebuie să te autentifici.' });
      send(res, 200, { email: u.email, rol: u.role });
    },
  };

  return async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (req.method === 'GET' && path === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...NO_CACHE });
      return res.end(INDEX);
    }
    const handler = routes[`${req.method} ${path}`];
    // raspuns scurt, fara detalii despre ce exista pe server (ADMITERE-53)
    if (!handler) return send(res, 404, { eroare: 'Pagina nu există.' });
    try {
      let body = {};
      if (req.method !== 'GET') {
        // doar json si doar de pe site-ul nostru, ca alt site sa nu trimita cereri in numele userului (ADMITERE-53 regula 11)
        // fara Origin (curl, teste) e lasat sa treaca: browserele il trimit mereu la POST
        // pe VPS nginx trebuie sa pastreze Host (proxy_set_header Host $host)
        const origin = req.headers.origin;
        if (origin && origin !== `http://${req.headers.host}` && origin !== `https://${req.headers.host}`) return send(res, 403, { eroare: 'Cerere invalidă.' });
        if (!req.headers['content-type']?.startsWith('application/json')) return send(res, 415, { eroare: 'Cerere invalidă.' });
        body = await readJson(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, { eroare: 'Cerere invalidă.' });
      }
      await handler(req, res, body);
    } catch (err) {
      if (err.status) return send(res, err.status, { eroare: 'Cerere invalidă.' });
      // doar codul erorii in log, fara date din cerere (ADMITERE-20 M01, ADMITERE-53 regula 8)
      console.error('eroare server', err.code ?? err.name);
      send(res, 500, { eroare: 'A apărut o eroare. Încearcă din nou.' });
    }
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3000);
  // pe VPS ramane 127.0.0.1, in spatele nginx; HOST se schimba doar daca e nevoie
  const host = process.env.HOST ?? '127.0.0.1';
  const db = await openDb();
  http.createServer(createApp(db)).listen(port, host, () => console.log(`RoAdmitere pornit: http://localhost:${port}`));
}
