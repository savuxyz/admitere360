// rulare: npm test (baza din TEST_DATABASE_URL se goleste la fiecare rulare)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openDb, createApp } from './server.js';

const URL_TEST = process.env.TEST_DATABASE_URL;
// testele sterg tot din baza, deci refuzam orice baza care nu e clar de test (ex. cea de pe VPS)
if (!URL_TEST || !/test/i.test(new URL(URL_TEST).pathname)) {
  throw new Error('Seteaza TEST_DATABASE_URL catre o baza de test, ex. postgresql://localhost:5432/admitere360_test');
}
const fresh = await openDb(URL_TEST);
await fresh.query('TRUNCATE users CASCADE');
await fresh.end();
const db = await openDb(URL_TEST);
const row = async (sql, params) => (await db.query(sql, params)).rows[0];

const server = http.createServer(createApp(db)).listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
test.after(async () => { server.close(); await db.end(); });

async function call(method, path, data) {
  const r = await fetch(base + path, { method, headers: data ? { 'Content-Type': 'application/json' } : {}, body: data && JSON.stringify(data) });
  return { status: r.status, body: await r.json().catch(() => null) };
}

const cont = (email, parola = 'parola123') => ({ email, parola, confirmare: parola, termeni: true });

test('ADMITERE-68: cont nou cu date valide', async () => {
  const r = await call('POST', '/api/register', cont('ana.pop@exemplu.demo'));
  assert.equal(r.status, 201);
  const u = await row('SELECT role, email_verified, password_hash FROM users WHERE email = $1', ['ana.pop@exemplu.demo']);
  assert.equal(u.role, 'candidate');
  assert.equal(u.email_verified, true);
  assert.ok(!u.password_hash.includes('parola123'));
});

test('ADMITERE-68: acelasi e-mail nu face al doilea cont', async () => {
  await call('POST', '/api/register', cont('dublu@exemplu.demo'));
  const r = await call('POST', '/api/register', cont('DUBLU@exemplu.demo'));
  assert.equal(r.status, 400);
  assert.equal(r.body.erori.email, 'Există deja un cont cu această adresă.');
  assert.equal((await row('SELECT COUNT(*)::int n FROM users WHERE lower(email) = $1', ['dublu@exemplu.demo'])).n, 1);
});

test('ADMITERE-68: campuri lipsa si gresite', async () => {
  let r = await call('POST', '/api/register', {});
  assert.deepEqual(r.body.erori, {
    email: 'Introdu adresa de e-mail.',
    parola: 'Introdu o parolă.',
    confirmare: 'Confirmă parola.',
    termeni: 'Trebuie să accepți Termenii și Politica de confidențialitate.',
  });
  r = await call('POST', '/api/register', { email: 'ana@', parola: 'abc', confirmare: 'abd', termeni: true });
  assert.equal(r.body.erori.email, 'Adresa de e-mail nu este validă.');
  assert.equal(r.body.erori.parola, 'Parola trebuie să aibă cel puțin 8 caractere, o literă și o cifră.');
  assert.equal(r.body.erori.confirmare, 'Parolele nu coincid.');
  r = await call('POST', '/api/register', cont('cifre@exemplu.demo', '12345678'));
  assert.ok(r.body.erori.parola);
});

test('ADMITERE-68: rolul nu se poate alege din cerere', async () => {
  await call('POST', '/api/register', { ...cont('hacker@exemplu.demo'), role: 'admin', rol: 'admin' });
  assert.equal((await row('SELECT role FROM users WHERE email = $1', ['hacker@exemplu.demo'])).role, 'candidate');
});

async function as(sid, method, path, data) {
  const headers = sid ? { Cookie: sid } : {};
  if (data) headers['Content-Type'] = 'application/json';
  const r = await fetch(base + path, { method, headers, body: data && JSON.stringify(data) });
  return { status: r.status, body: await r.json().catch(() => null), sid: r.headers.get('set-cookie')?.split(';')[0] };
}

test('ADMITERE-69: parola gresita nu intra', async () => {
  const r = await call('POST', '/api/login', { email: 'ana@exemplu.demo', parola: 'gresita123' });
  assert.equal(r.status, 401);
  assert.equal(r.body.eroare, 'E-mailul sau parola sunt incorecte.');
  const r2 = await call('POST', '/api/login', { email: 'nimeni@exemplu.demo', parola: 'gresita123' });
  assert.deepEqual(r2.body, r.body);
});

test('ADMITERE-69: conturile demo intra si ajung la rolul lor', async () => {
  for (const [email, rol] of [['ana@exemplu.demo', 'candidate'], ['operator@aurora.demo', 'operator'], ['admin@aurora.demo', 'admin']]) {
    const { status, sid } = await as(null, 'POST', '/api/login', { email, parola: 'demo1234' });
    assert.equal(status, 200);
    const me = await as(sid, 'GET', '/api/me');
    assert.deepEqual(me.body, { email, rol });
  }
});

test('ADMITERE-69: optiunea Tine-ma minte controleaza cookie-ul persistent', async () => {
  const login = (remember) => fetch(base + '/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'ana@exemplu.demo', parola: 'demo1234', ...(remember === undefined ? {} : { remember }) }),
  });
  const remembered = await login(undefined);
  assert.match(remembered.headers.get('set-cookie') ?? '', /Max-Age=604800/);
  const explicitlyRemembered = await login(true);
  assert.match(explicitlyRemembered.headers.get('set-cookie') ?? '', /Max-Age=604800/);
  const sessionOnly = await login(false);
  assert.doesNotMatch(sessionOnly.headers.get('set-cookie') ?? '', /Max-Age=/);
});

test('ADMITERE-69: cont nou -> login -> logout inchide accesul', async () => {
  await call('POST', '/api/register', cont('ion@exemplu.demo'));
  const { sid } = await as(null, 'POST', '/api/login', { email: 'ION@exemplu.demo', parola: 'parola123' });
  assert.match(sid, /^sid=[a-f0-9]{64}$/);
  assert.equal((await as(sid, 'GET', '/api/me')).status, 200);
  await as(sid, 'POST', '/api/logout', {});
  assert.equal((await as(sid, 'GET', '/api/me')).status, 401);
});

test('ADMITERE-69: fara login nu ai acces', async () => {
  assert.equal((await call('GET', '/api/me')).status, 401);
  assert.equal((await as('sid=' + 'a'.repeat(64), 'GET', '/api/me')).status, 401);
});

test('ADMITERE-70: mesaje la login cu campuri lipsa sau gresite', async () => {
  let r = await call('POST', '/api/login', {});
  assert.deepEqual(r.body.erori, { email: 'Introdu adresa de e-mail.', parola: 'Introdu parola.' });
  r = await call('POST', '/api/login', { email: 'ana@', parola: 'x' });
  assert.equal(r.body.erori.email, 'Adresa de e-mail nu este validă.');
});

test('ADMITERE-70: dupa 5 parole gresite contul se blocheaza 15 minute', async () => {
  await call('POST', '/api/register', cont('blocat@exemplu.demo'));
  const gresit = { email: 'blocat@exemplu.demo', parola: 'gresita123' };
  for (let i = 1; i <= 4; i++) assert.equal((await call('POST', '/api/login', gresit)).status, 401);
  const r = await call('POST', '/api/login', gresit);
  assert.equal(r.status, 429);
  assert.equal(r.body.eroare, 'Prea multe încercări. Încearcă din nou peste 15 minute.');
  assert.equal((await call('POST', '/api/login', { ...gresit, parola: 'parola123' })).status, 429);
  await db.query('UPDATE users SET locked_until = 0 WHERE email = $1', ['blocat@exemplu.demo']);
  assert.equal((await call('POST', '/api/login', { ...gresit, parola: 'parola123' })).status, 200);
});

test('ADMITERE-70: paginile nu raman in cache dupa logout', async () => {
  for (const p of ['/', '/api/me']) assert.equal((await fetch(base + p)).headers.get('cache-control'), 'no-store');
});

test('ADMITERE-70: cereri ciudate primesc raspuns scurt, fara detalii', async () => {
  let r = await fetch(base + '/api/login', { method: 'POST', body: 'email=a&parola=b', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  assert.equal(r.status, 415);
  r = await fetch(base + '/api/login', { method: 'POST', body: '{nu e json', headers: { 'Content-Type': 'application/json' } });
  assert.equal(r.status, 400);
  r = await fetch(base + '/api/login', { method: 'POST', body: JSON.stringify({ email: 'x'.repeat(20_000) }), headers: { 'Content-Type': 'application/json' } });
  assert.equal(r.status, 413);
  r = await fetch(base + '/admin');
  assert.equal(r.status, 404);
  assert.deepEqual(await r.json(), { eroare: 'Pagina nu există.' });
});

async function candidatNou(email) {
  await call('POST', '/api/register', cont(email));
  return (await as(null, 'POST', '/api/login', { email, parola: 'parola123' })).sid;
}
const personal = {
  lastName: 'Popescu', firstName: 'Ana-Maria', birthDate: '2007-03-14', citizenship: 'ro', phone: '+40 712 345 678',
};
const studii = {
  studyCountry: 'RO', highSchool: 'Colegiul Exemplu', graduationYear: '2026', track: 'Matematică-informatică',
  bacStatus: 'Promovat', bacAverage: '8,75', studiedAbroad: false,
};

test('ADMITERE-50: fara login nu ai profil, operatorul si adminul nu au acces', async () => {
  assert.equal((await call('GET', '/api/profile')).status, 401);
  assert.equal((await call('PUT', '/api/profile/date-personale', personal)).status, 401);
  for (const email of ['operator@aurora.demo', 'admin@aurora.demo']) {
    const { sid } = await as(null, 'POST', '/api/login', { email, parola: 'demo1234' });
    const r = await as(sid, 'GET', '/api/profile');
    assert.equal(r.status, 403);
    assert.deepEqual(r.body, { eroare: 'Acces interzis.' });
  }
});

test('ADMITERE-50: profil gol la inceput, pasul 1', async () => {
  const sid = await candidatNou('gol@exemplu.demo');
  const r = await as(sid, 'GET', '/api/profile');
  assert.equal(r.status, 200);
  assert.equal(r.body.pas, 1);
  assert.equal(r.body.complet, false);
  assert.equal(r.body.email, 'gol@exemplu.demo');
  assert.equal(r.body.datePersonale.lastName, null);
  assert.equal(r.body.studii.studiedAbroad, false);
});

test('ADMITERE-50: salvare partiala ramane la pasul 1, cu mesajul din 63', async () => {
  const sid = await candidatNou('partial@exemplu.demo');
  const r = await as(sid, 'PUT', '/api/profile/date-personale', { lastName: 'Ionescu' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { pas: 1, mesaj: 'Datele au fost salvate. Poți continua mai târziu.' });
  const p = await as(sid, 'GET', '/api/profile');
  assert.equal(p.body.datePersonale.lastName, 'Ionescu');
  assert.equal(p.body.datePersonale.firstName, null);
});

test('ADMITERE-50: continua cere campurile obligatorii (TC-03)', async () => {
  const sid = await candidatNou('lipsa@exemplu.demo');
  const r = await as(sid, 'PUT', '/api/profile/date-personale', { continua: true });
  assert.equal(r.status, 400);
  assert.equal(r.body.eroare, 'Corectează câmpurile marcate.');
  assert.deepEqual(r.body.erori, {
    lastName: 'Introdu numele.', firstName: 'Introdu prenumele.', birthDate: 'Selectează data nașterii.',
    citizenship: 'Selectează cetățenia.', phone: 'Introdu numărul de telefon.',
  });
  assert.equal((await as(sid, 'GET', '/api/profile')).body.pas, 1);
});

test('ADMITERE-50: valorile gresite sunt refuzate si la salvarea partiala', async () => {
  const sid = await candidatNou('gresit@exemplu.demo');
  const azi = new Date();
  const preTanar = `${azi.getFullYear() - 10}-01-01`;
  let r = await as(sid, 'PUT', '/api/profile/date-personale', {
    lastName: 'P0pescu', firstName: 'A', birthDate: preTanar, citizenship: 'XX', phone: '0712',
  });
  assert.deepEqual(r.body.erori, {
    lastName: 'Numele conține caractere nepermise.', firstName: 'Prenumele conține caractere nepermise.',
    birthDate: 'Vârsta trebuie să fie între 16 și 100 de ani.', citizenship: 'Selectează o valoare din listă.',
    phone: 'Numărul de telefon nu este valid.',
  });
  r = await as(sid, 'PUT', '/api/profile/date-personale', { birthDate: '2007-02-31' });
  assert.equal(r.body.erori.birthDate, 'Data nașterii nu este validă.');
  r = await as(sid, 'PUT', '/api/profile/date-personale', { ...personal, addressLocality: 'Iasi', continua: true });
  assert.deepEqual(r.body.erori, { addressStreet: 'Completează strada și numărul.' });
});

test('ADMITERE-50: pasul 2 doar dupa pasul 1, media obligatorie daca a promovat', async () => {
  const sid = await candidatNou('studii@exemplu.demo');
  assert.equal((await as(sid, 'PUT', '/api/profile/studii', studii)).status, 409);
  assert.equal((await as(sid, 'PUT', '/api/profile/date-personale', { ...personal, continua: true })).body.pas, 2);
  let r = await as(sid, 'PUT', '/api/profile/studii', { ...studii, bacAverage: '', continua: true });
  assert.deepEqual(r.body.erori, { bacAverage: 'Introdu media generală.' });
  r = await as(sid, 'PUT', '/api/profile/studii', { ...studii, bacAverage: '10,5', track: 'Real', graduationYear: '1980' });
  assert.deepEqual(r.body.erori, {
    bacAverage: 'Media trebuie să fie între 6,00 și 10,00.', track: 'Selectează o valoare din listă.',
    graduationYear: 'Anul absolvirii nu este valid.',
  });
  r = await as(sid, 'PUT', '/api/profile/studii', { ...studii, bacStatus: 'În curs', bacAverage: '', continua: true });
  assert.equal(r.body.pas, 3);
});

test('ADMITERE-50: datele raman dupa logout si login (TC-05)', async () => {
  let sid = await candidatNou('tc05@exemplu.demo');
  await as(sid, 'PUT', '/api/profile/date-personale', { ...personal, continua: true });
  assert.equal((await as(sid, 'PUT', '/api/profile/studii', { ...studii, continua: true })).body.pas, 3);
  await as(sid, 'POST', '/api/logout', {});
  sid = (await as(null, 'POST', '/api/login', { email: 'tc05@exemplu.demo', parola: 'parola123' })).sid;
  const r = await as(sid, 'GET', '/api/profile');
  assert.equal(r.body.pas, 3);
  assert.deepEqual(r.body.datePersonale, {
    lastName: 'Popescu', firstName: 'Ana-Maria', birthDate: '2007-03-14', citizenship: 'RO', phone: '+40712345678',
    addressLocality: null, addressStreet: null,
  });
  assert.deepEqual(r.body.studii, {
    studyCountry: 'RO', highSchool: 'Colegiul Exemplu', graduationYear: 2026, track: 'Matematică-informatică',
    bacStatus: 'Promovat', bacAverage: 8.75, studiedAbroad: false,
  });
  await as(sid, 'PUT', '/api/profile/date-personale', { ...personal, phone: '' });
  assert.equal((await as(sid, 'GET', '/api/profile')).body.pas, 3);
});

test('ADMITERE-50 / ADMITERE-100: doi candidati isi vad doar profilul lor (TC-07)', async () => {
  const a = await candidatNou('cand.a@exemplu.demo');
  const b = await candidatNou('cand.b@exemplu.demo');
  await as(a, 'PUT', '/api/profile/date-personale', { ...personal, lastName: 'Albu' });
  await as(b, 'PUT', '/api/profile/date-personale', { ...personal, lastName: 'Barbu' });
  const idB = (await row('SELECT id FROM users WHERE email = $1', ['cand.b@exemplu.demo'])).id;
  await as(a, 'PUT', '/api/profile/date-personale', { lastName: 'Atac', user_id: idB, userId: idB, role: 'admin' });
  assert.equal((await as(a, 'GET', '/api/profile')).body.datePersonale.lastName, 'Atac');
  assert.equal((await as(b, 'GET', '/api/profile')).body.datePersonale.lastName, 'Barbu');
  assert.equal((await row('SELECT role FROM users WHERE email = $1', ['cand.a@exemplu.demo'])).role, 'candidate');
});

test('ADMITERE-70: alt site nu poate trimite cereri in numele userului', async () => {
  const post = (origin) => fetch(base + '/api/logout', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json', Origin: origin } });
  assert.equal((await post('https://site-rau.demo')).status, 403);
  assert.equal((await post('null')).status, 403);
  assert.equal((await post(base)).status, 200);
});
