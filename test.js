// rulare: npm test (baza din TEST_DATABASE_URL se goleste la fiecare rulare)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, createApp, AURORA } from './server.js';

const URL_TEST = process.env.TEST_DATABASE_URL;
// testele sterg tot din baza, deci refuzam orice baza care nu e clar de test (ex. cea de pe VPS)
if (!URL_TEST || !/test/i.test(new URL(URL_TEST).pathname)) {
  throw new Error('Seteaza TEST_DATABASE_URL catre o baza de test, ex. postgresql://localhost:5432/admitere360_test');
}
const fresh = await openDb(URL_TEST);
await fresh.query('TRUNCATE users CASCADE');
await fresh.query("DELETE FROM programs WHERE code LIKE 'PRG-AUR%'");
await fresh.end();
const db = await openDb(URL_TEST);
const row = async (sql, params) => (await db.query(sql, params)).rows[0];

// documentele de test merg intr-un folder temporar, nu in storage/
const documentsDir = mkdtempSync(join(tmpdir(), 'admitere360-docs-'));
const server = http.createServer(createApp(db, { documentsDir })).listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
test.after(async () => { server.close(); await db.end(); rmSync(documentsDir, { recursive: true, force: true }); });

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
  for (const p of ['/', '/cont', '/api/me']) assert.equal((await fetch(base + p)).headers.get('cache-control'), 'no-store');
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

test('ADMITERE-70: o adresa invalida primeste 400 si serverul ramane pornit', { timeout: 5000 }, async () => {
  const { port } = server.address();
  const status = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '//' }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject);
  });
  assert.equal(status, 400);
  assert.equal((await fetch(base + '/')).status, 200);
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
    addressLocality: null, addressStreet: null, addressCounty: null, cnp: null, idSeries: null, idIssuer: null, idExpiry: null,
  });
  assert.deepEqual(r.body.studii, {
    studyCountry: 'RO', highSchool: 'Colegiul Exemplu', graduationYear: 2026, track: 'Matematică-informatică',
    bacStatus: 'Promovat', bacAverage: 8.75, studiedAbroad: false, niveluri: { colegiu: null, licenta: null, master: null },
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


// ---------- ADMITERE-87: documente (cazurile de test din ADMITERE-65 sect. 14) ----------
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082', 'hex');
const pdfCu = (text) => Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(text), Buffer.from('\n%%EOF\n')]);

async function upload(sid, tip, buf, nume = 'act.pdf', id) {
  const r = await fetch(base + (id ? `/api/documents/${id}` : `/api/documents?tip=${tip}`), {
    method: id ? 'PUT' : 'POST',
    headers: { Cookie: sid, 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(nume) },
    body: buf,
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}

// candidat nou, cu pasii 1 si 2 completati
async function candidatCuStudii(email) {
  await call('POST', '/api/register', cont(email));
  const { sid } = await as(null, 'POST', '/api/login', { email, parola: 'parola123' });
  await as(sid, 'PUT', '/api/profile/date-personale', { lastName: 'Pop', firstName: 'Ana', birthDate: '2006-05-10', citizenship: 'RO', phone: '+40712345678', continua: true });
  await as(sid, 'PUT', '/api/profile/studii', { studyCountry: 'RO', highSchool: 'Colegiul Exemplu', graduationYear: 2025, track: 'Filologie', bacStatus: 'Promovat', bacAverage: '8,50', studiedAbroad: false, continua: true });
  return sid;
}

test('ADMITERE-87: documentele se incarca doar dupa datele personale si studii', async () => {
  await call('POST', '/api/register', cont('fara.studii@exemplu.demo'));
  const { sid } = await as(null, 'POST', '/api/login', { email: 'fara.studii@exemplu.demo', parola: 'parola123' });
  const r = await upload(sid, 'identity_card', PDF);
  assert.equal(r.status, 409);
  assert.equal(r.body.eroare, 'Completează mai întâi datele personale și studiile.');
});

test('ADMITERE-87: lista arata documentele obligatorii care lipsesc', async () => {
  const sid = await candidatCuStudii('doc.lista@exemplu.demo');
  const r = await as(sid, 'GET', '/api/documents');
  assert.equal(r.status, 200);
  assert.equal(r.body.complet, false);
  assert.deepEqual(r.body.lipsa.map((l) => l.mesaj), ['Încarcă actul de identitate.', 'Încarcă diploma de bacalaureat.', 'Încarcă foaia matricolă.']);
  assert.equal(r.body.tipuri.length, 17);
  assert.equal(r.body.tipuri.find((t) => t.cod === 'graduation_certificate').cerut, true);
  assert.equal(r.body.tipuri.find((t) => t.cod === 'cv').cerut, false);
});

test('ADMITERE-87 T-01: PDF corect se incarca si apare in lista', async () => {
  const sid = await candidatCuStudii('doc.ok@exemplu.demo');
  const r = await upload(sid, 'transcript', PDF, 'foaie matricolă.pdf');
  assert.equal(r.status, 201);
  const d = r.body.documente[0];
  assert.equal(d.tip, 'transcript');
  assert.equal(d.nume, 'foaie matricolă.pdf');
  assert.equal(d.status, 'Încărcat');
  assert.equal(d.marime, PDF.length);
  assert.equal(d.format, 'application/pdf');
  assert.ok(!r.body.lipsa.some((l) => l.tip === 'transcript'));
});

test('ADMITERE-87 T-02: un fisier redenumit .pdf e respins dupa continut', async () => {
  const sid = await candidatCuStudii('doc.fals@exemplu.demo');
  const r = await upload(sid, 'transcript', Buffer.from('MZ executabil'), 'virus.pdf');
  assert.equal(r.status, 400);
  assert.equal(r.body.eroare, 'Formatul fișierului nu este acceptat. Folosește PDF, JPG sau PNG.');
  const docx = await upload(sid, 'transcript', Buffer.from('PK\x03\x04 word'), 'cerere.docx');
  assert.equal(docx.body.eroare, 'Formatul fișierului nu este acceptat. Folosește PDF, JPG sau PNG.');
});

test('ADMITERE-87 T-03: fisierul peste 10 MB e respins', async () => {
  const sid = await candidatCuStudii('doc.mare@exemplu.demo');
  const r = await upload(sid, 'transcript', pdfCu('0'.repeat(10 * 1024 * 1024 + 1)), 'mare.pdf');
  assert.equal(r.status, 413);
  assert.equal(r.body.eroare, 'Fișierul depășește 10 MB.');
});

test('ADMITERE-87: fisier corupt sau protejat cu parola e respins', async () => {
  const sid = await candidatCuStudii('doc.corupt@exemplu.demo');
  assert.equal((await upload(sid, 'transcript', Buffer.from('%PDF-1.4 taiat'))).body.eroare, 'Fișierul nu poate fi deschis.');
  assert.equal((await upload(sid, 'transcript', pdfCu('/Encrypt 5 0 R'))).body.eroare, 'Fișierul este protejat cu parolă.');
  assert.equal((await upload(sid, 'transcript', Buffer.alloc(0))).body.eroare, 'Fișierul nu poate fi deschis.');
});

test('ADMITERE-87 T-04: la actul de identitate se pot pune doar 2 fisiere', async () => {
  const sid = await candidatCuStudii('doc.limita@exemplu.demo');
  assert.equal((await upload(sid, 'identity_card', PDF, 'fata.pdf')).status, 201);
  assert.equal((await upload(sid, 'identity_card', PNG, 'verso.png')).status, 201);
  const r = await upload(sid, 'identity_card', PDF, 'al-treilea.pdf');
  assert.equal(r.status, 400);
  assert.equal(r.body.eroare, 'Ai depășit numărul maxim de fișiere pentru acest tip.');
});

test('ADMITERE-87 T-05: inlocuirea face o versiune noua, cea veche ramane', async () => {
  const sid = await candidatCuStudii('doc.inlocuire@exemplu.demo');
  const { body } = await upload(sid, 'transcript', PDF, 'v1.pdf');
  const r = await upload(sid, 'transcript', PNG, 'v2.png', body.id);
  assert.equal(r.status, 200);
  const d = r.body.documente.find((x) => x.id === body.id);
  assert.equal(d.nume, 'v2.png');
  assert.equal(d.versiune, 2);
  assert.equal((await row('SELECT COUNT(*)::int n FROM document_versions WHERE document_id = $1', [body.id])).n, 2);
});

test('ADMITERE-87: stergerea scoate documentul si fisierele lui', async () => {
  const sid = await candidatCuStudii('doc.sterge@exemplu.demo');
  const { body } = await upload(sid, 'cv', PDF, 'cv.pdf');
  const inainte = readdirSync(documentsDir).length;
  const r = await as(sid, 'DELETE', `/api/documents/${body.id}`, {});
  assert.equal(r.status, 200);
  assert.equal(r.body.documente.length, 0);
  assert.equal(readdirSync(documentsDir).length, inainte - 1);
  assert.equal((await as(sid, 'DELETE', `/api/documents/${body.id}`, {})).status, 404);
});

test('ADMITERE-87 T-07: alt candidat nu poate vedea, inlocui sau sterge documentul', async () => {
  const ana = await candidatCuStudii('doc.ana@exemplu.demo');
  const ion = await candidatCuStudii('doc.ion@exemplu.demo');
  const { body } = await upload(ana, 'transcript', PDF);
  const vezi = await fetch(`${base}/api/documents/${body.id}/fisier`, { headers: { Cookie: ana } });
  assert.equal(vezi.status, 200);
  assert.equal(vezi.headers.get('content-type'), 'application/pdf');
  assert.deepEqual(Buffer.from(await vezi.arrayBuffer()), PDF);
  assert.equal((await fetch(`${base}/api/documents/${body.id}/fisier`, { headers: { Cookie: ion } })).status, 404);
  assert.equal((await fetch(`${base}/api/documents/${body.id}/fisier`)).status, 401);
  assert.equal((await upload(ion, 'transcript', PNG, 'x.png', body.id)).status, 404);
  assert.equal((await as(ion, 'DELETE', `/api/documents/${body.id}`, {})).status, 404);
  assert.equal((await as(ion, 'GET', '/api/documents')).body.documente.length, 0);
});

test('ADMITERE-87 T-11: acelasi fisier de doua ori da avertizare, nu blocare', async () => {
  const sid = await candidatCuStudii('doc.dublu@exemplu.demo');
  await upload(sid, 'transcript', PDF, 'a.pdf');
  const r = await upload(sid, 'transcript', PDF, 'b.pdf');
  assert.equal(r.status, 201);
  assert.equal(r.body.avertizare, 'Ai încărcat deja acest fișier.');
});

test('ADMITERE-87: operatorul nu are acces la documentele candidatilor', async () => {
  const { sid } = await as(null, 'POST', '/api/login', { email: 'operator@aurora.demo', parola: 'demo1234' });
  assert.equal((await as(sid, 'GET', '/api/documents')).status, 403);
});

test('ADMITERE-87: tipul trebuie sa existe in catalog', async () => {
  const sid = await candidatCuStudii('doc.tip@exemplu.demo');
  assert.equal((await upload(sid, 'nu_exista', PDF)).body.eroare, 'Alege tipul documentului.');
});

test('ADMITERE-87: numele fisierului se curata', async () => {
  const sid = await candidatCuStudii('doc.nume@exemplu.demo');
  const r = await upload(sid, 'cv', PDF, '../../etc/<cv>.pdf');
  assert.equal(r.body.documente[0].nume, 'cv.pdf');
});

test('ADMITERE-87: verificarea dosarului cere documentele obligatorii', async () => {
  const sid = await candidatCuStudii('doc.dosar@exemplu.demo');
  let r = await as(sid, 'POST', '/api/documents/verifica', {});
  assert.equal(r.status, 400);
  assert.equal(r.body.eroare, 'Mai ai de completat:');
  assert.equal(r.body.deCompletat.length, 3);
  await upload(sid, 'identity_card', PDF);
  await upload(sid, 'graduation_certificate', PDF); // adeverinta tine locul diplomei
  const { body } = await upload(sid, 'transcript', PDF);
  r = await as(sid, 'POST', '/api/documents/verifica', {});
  assert.equal(r.status, 200);
  assert.equal(r.body.mesaj, 'Dosarul de bază este complet.');
  assert.equal((await as(sid, 'GET', '/api/profile')).body.complet, true);
  // daca sterge un document obligatoriu, dosarul nu mai e complet
  await as(sid, 'DELETE', `/api/documents/${body.id}`, {});
  assert.equal((await as(sid, 'GET', '/api/profile')).body.complet, false);
});

test('ADMITERE-87: dupa modificarea profilului dosarul trebuie verificat din nou', async () => {
  const sid = await candidatCuStudii('doc.reverificare@exemplu.demo');
  for (const tip of ['identity_card', 'high_school_diploma', 'transcript']) await upload(sid, tip, PDF);
  assert.equal((await as(sid, 'POST', '/api/documents/verifica', {})).status, 200);
  await as(sid, 'PUT', '/api/profile/studii', { studyCountry: 'MD', highSchool: 'Liceul Exemplu', graduationYear: 2025, track: 'Filologie', bacStatus: 'Promovat', bacAverage: '9,00', studiedAbroad: true, continua: true });
  assert.equal((await as(sid, 'GET', '/api/profile')).body.complet, false);
  await as(sid, 'PUT', '/api/profile/date-personale', { lastName: '', continua: false });
  const r = await as(sid, 'POST', '/api/documents/verifica', {});
  assert.deepEqual(r.body.deCompletat.map((x) => x.pas), [1, 3]);
});

test('ADMITERE-87: cu studii in strainatate se cere si actul de recunoastere', async () => {
  const sid = await candidatCuStudii('doc.strainatate@exemplu.demo');
  await as(sid, 'PUT', '/api/profile/studii', { studyCountry: 'MD', highSchool: 'Liceul Exemplu', graduationYear: 2025, track: 'Filologie', bacStatus: 'Promovat', bacAverage: '9,00', studiedAbroad: true, continua: true });
  const r = await as(sid, 'GET', '/api/documents');
  assert.ok(r.body.lipsa.some((l) => l.tip === 'foreign_studies_recognition'));
});

test('ADMITERE-87: incarcarea fara antetul X-File-Name e refuzata', async () => {
  const sid = await candidatCuStudii('doc.antet@exemplu.demo');
  const r = await fetch(`${base}/api/documents?tip=cv`, { method: 'POST', headers: { Cookie: sid, 'Content-Type': 'application/pdf' }, body: PDF });
  assert.equal(r.status, 400);
});


// ---------- ADMITERE-91: depunerea candidaturii ----------
async function candidatCuDosar(email) {
  const sid = await candidatCuStudii(email);
  for (const tip of ['identity_card', 'high_school_diploma', 'transcript']) await upload(sid, tip, pdfCu(tip), `${tip}.pdf`);
  return sid;
}
const aplica = async (sid, program) => (await as(sid, 'POST', '/api/applications', { program })).body.id;
const trimite = (sid, id) => as(sid, 'POST', `/api/applications/${id}/trimite`, {});

test('ADMITERE-91: programele se vad doar dupa login si au cele 18 din ADMITERE-88', async () => {
  assert.equal((await call('GET', '/api/programs')).status, 401);
  const sid = await candidatCuStudii('cand.programe@exemplu.demo');
  const r = await as(sid, 'GET', '/api/programs');
  assert.equal(r.body.programe.length, 18);
  assert.equal(r.body.programe.some((p) => p.aplicat), false);
});

test('ADMITERE-91: o singura candidatura la un program', async () => {
  const sid = await candidatCuStudii('cand.dubla@exemplu.demo');
  assert.equal((await as(sid, 'POST', '/api/applications', { program: 'PRG-UAIC-001' })).status, 201);
  const r = await as(sid, 'POST', '/api/applications', { program: 'PRG-UAIC-001' });
  assert.equal(r.status, 409);
  assert.equal(r.body.eroare, 'Ai deja o candidatură la acest program.');
  assert.equal((await as(sid, 'POST', '/api/applications', { program: 'NU-EXISTA' })).status, 404);
  assert.equal((await as(sid, 'POST', '/api/applications', { program: ['x'] })).status, 404);
});

test('ADMITERE-91: dosarul incomplet nu se trimite si spune ce lipseste', async () => {
  const sid = await candidatCuStudii('cand.incomplet@exemplu.demo');
  const id = await aplica(sid, 'PRG-UAIC-001');
  const r = await trimite(sid, id);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body.deCompletat.map((x) => x.tip), ['identity_card', 'high_school_diploma', 'transcript']);
  const { candidaturi } = (await as(sid, 'GET', '/api/applications')).body;
  assert.equal(candidaturi[0].status, 'Ciornă');
  assert.equal(candidaturi[0].deCompletat.length, 3);
});

test('ADMITERE-91: candidatura completa se trimite o singura data, cu versiunea documentelor de atunci', async () => {
  const sid = await candidatCuDosar('cand.complet@exemplu.demo');
  await upload(sid, 'cv', PDF, 'cv.pdf');
  const id = await aplica(sid, 'PRG-UAIC-001');
  const [r1, r2] = await Promise.all([trimite(sid, id), trimite(sid, id)]);
  assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);
  const { candidaturi } = (await as(sid, 'GET', '/api/applications')).body;
  assert.equal(candidaturi[0].status, 'Trimisă');
  assert.ok(candidaturi[0].trimisaLa);
  const trimise = async () => (await db.query('SELECT requested_type, document_version_id FROM application_documents WHERE application_id = $1 ORDER BY 1', [id])).rows;
  const inainte = await trimise();
  assert.deepEqual(inainte.map((x) => x.requested_type), ['high_school_diploma', 'identity_card', 'transcript']);
  const { documente } = (await as(sid, 'GET', '/api/documents')).body;
  assert.equal((await upload(sid, 'transcript', PNG, 'nou.png', documente.find((d) => d.tip === 'transcript').id)).status, 200);
  assert.deepEqual(await trimise(), inainte);
});

test('ADMITERE-91 / T-06: dupa trimitere profilul si documentele trimise sunt blocate', async () => {
  const sid = await candidatCuDosar('cand.blocat@exemplu.demo');
  await upload(sid, 'cv', PDF, 'cv.pdf');
  await trimite(sid, await aplica(sid, 'PRG-UAIC-001'));
  assert.equal((await as(sid, 'GET', '/api/profile')).body.blocat, true);
  assert.equal((await as(sid, 'PUT', '/api/profile/date-personale', { lastName: 'Alt', continua: false })).status, 409);
  assert.equal((await as(sid, 'PUT', '/api/profile/studii', { continua: false })).status, 409);
  const { documente } = (await as(sid, 'GET', '/api/documents')).body;
  const id = (tip) => documente.find((d) => d.tip === tip).id;
  const r = await as(sid, 'DELETE', `/api/documents/${id('transcript')}`, {});
  assert.equal(r.status, 409);
  assert.equal(r.body.eroare, 'Documentul este folosit într-o candidatură trimisă.');
  assert.equal((await fetch(`${base}/api/documents/${id('transcript')}/fisier`, { headers: { Cookie: sid } })).status, 200);
  assert.equal((await as(sid, 'DELETE', `/api/documents/${id('cv')}`, {})).status, 200);
});

test('ADMITERE-91 / T-12: acelasi dosar merge la mai multe programe, la master se cere licenta', async () => {
  const sid = await candidatCuDosar('cand.multe@exemplu.demo');
  const licenta = await aplica(sid, 'PRG-UAIC-001');
  const alta = await aplica(sid, 'PRG-UBB-001');
  const master = await aplica(sid, 'PRG-UAIC-004');
  assert.equal((await trimite(sid, licenta)).status, 200);
  assert.equal((await trimite(sid, alta)).status, 200);
  const r = await trimite(sid, master);
  assert.equal(r.status, 400);
  assert.deepEqual(r.body.deCompletat.map((x) => x.text), ['Încarcă diploma de licență.']);
  await upload(sid, 'bachelor_diploma', PDF, 'licenta.pdf');
  assert.equal((await trimite(sid, master)).status, 200);
});

test('ADMITERE-91: dupa termen nu se mai poate trimite', async () => {
  const sid = await candidatCuDosar('cand.termen@exemplu.demo');
  const id = await aplica(sid, 'PRG-UB-004');
  await db.query("UPDATE programs SET application_deadline = CURRENT_DATE - 1 WHERE code = 'PRG-UB-004'");
  const r = await trimite(sid, id);
  assert.equal(r.status, 409);
  assert.equal(r.body.eroare, 'Perioada de înscriere la acest program s-a încheiat.');
  await db.query("UPDATE programs SET application_deadline = CURRENT_DATE WHERE code = 'PRG-UB-004'");
  assert.equal((await trimite(sid, id)).status, 200);
  await db.query("UPDATE programs SET application_deadline = NULL WHERE code = 'PRG-UB-004'");
});

test('ADMITERE-91: ciorna se poate sterge, candidatura trimisa nu', async () => {
  const sid = await candidatCuDosar('cand.sterge@exemplu.demo');
  const ciorna = await aplica(sid, 'PRG-UB-001');
  const trimisa = await aplica(sid, 'PRG-UB-002');
  await trimite(sid, trimisa);
  assert.equal((await as(sid, 'DELETE', `/api/applications/${ciorna}`, {})).status, 200);
  assert.equal((await as(sid, 'DELETE', `/api/applications/${trimisa}`, {})).status, 409);
});

test('ADMITERE-91: alt candidat sau operatorul nu ajung la candidatura', async () => {
  const ana = await candidatCuDosar('cand.ana@exemplu.demo');
  const ion = await candidatCuDosar('cand.ion@exemplu.demo');
  const id = await aplica(ana, 'PRG-UAIC-001');
  assert.equal((await trimite(ion, id)).status, 404);
  assert.equal((await as(ion, 'DELETE', `/api/applications/${id}`, {})).status, 404);
  assert.equal((await as(ion, 'GET', '/api/applications')).body.candidaturi.length, 0);
  const { sid } = await as(null, 'POST', '/api/login', { email: 'operator@aurora.demo', parola: 'demo1234' });
  assert.equal((await as(sid, 'GET', '/api/applications')).status, 403);
  assert.equal((await trimite(sid, id)).status, 403);
});

test('ADMITERE-75: in modul doar vizualizare merge login-ul, dar nu se modifica nimic', async () => {
  const demo = http.createServer(createApp(db, { documentsDir, doarVizualizare: true })).listen(0);
  const cere = (method, path, sid, data = {}) => fetch(`http://127.0.0.1:${demo.address().port}${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(sid && { Cookie: sid }) }, body: method === 'GET' ? undefined : JSON.stringify(data),
  });
  try {
    const nou = cont('doar.vizualizare@exemplu.demo');
    assert.equal((await cere('POST', '/api/register', null, nou)).status, 403);
    assert.equal(await row('SELECT 1 FROM users WHERE email = $1', [nou.email]), undefined);
    const login = await cere('POST', '/api/login', null, { email: 'ana@exemplu.demo', parola: 'demo1234' });
    assert.equal(login.status, 200);
    const sid = login.headers.get('set-cookie').split(';')[0];
    assert.equal((await (await cere('GET', '/api/me', sid)).json()).doarVizualizare, true);
    for (const path of ['/api/profile', '/api/documents', '/api/programs', '/api/applications']) assert.equal((await cere('GET', path, sid)).status, 200);
    const id = '00000000-0000-4000-8000-000000000000';
    for (const [m, path] of [['PUT', '/api/profile/social'], ['PUT', '/api/programs/PRG-UAIC-001/salvat'], ['POST', '/api/password'], ['PUT', '/api/profile/date-personale'], ['PUT', '/api/profile/studii'], ['POST', '/api/documents'], ['PUT', `/api/documents/${id}`],
      ['DELETE', `/api/documents/${id}`], ['POST', '/api/documents/verifica'], ['POST', '/api/applications'], ['POST', `/api/applications/${id}/trimite`], ['DELETE', `/api/applications/${id}`]])
      assert.equal((await cere(m, path, sid)).status, 403, `${m} ${path}`);
    assert.equal((await cere('POST', '/api/logout', sid)).status, 200);
  } finally { demo.close(); }
});

// ---------- ADMITERE-92/93: operator si administrator ----------
const intra = async (email, parola = 'demo1234') => (await as(null, 'POST', '/api/login', { email, parola })).sid;
const aurora = (extra) => ({
  universitate: AURORA[0], facultate: AURORA[1], oras: 'Cluj-Napoca', domeniu: 'Informatică', denumire: 'Informatică', ciclu: 'Licență', durata: 3,
  forma: 'Învățământ cu frecvență', limba: 'Română', finantare: 'Buget / Taxă', an: '2026-2027', termen: '', stare: 'Activ', ...extra,
});
async function dosarAurora(email) {
  await as(await intra('admin@aurora.demo'), 'POST', '/api/staff/programs', aurora({ cod: 'PRG-AUR-001' }));
  const sid = await candidatCuDosar(email);
  const id = await aplica(sid, 'PRG-AUR-001');
  assert.equal((await trimite(sid, id)).status, 200);
  return { sid, id };
}
const status = (sid, id, nou, motiv) => as(sid, 'POST', `/api/operator/applications/${id}/status`, { status: nou, motiv });

test('ADMITERE-92: fiecare rol ajunge doar la rutele lui', async () => {
  const candidat = await candidatCuStudii('rol.candidat@exemplu.demo');
  const operator = await intra('operator@aurora.demo');
  const admin = await intra('admin@aurora.demo');
  const id = '00000000-0000-4000-8000-000000000000';
  const rute = [
    ['GET', '/api/operator/applications', [operator]], ['GET', `/api/operator/applications/${id}`, [operator]],
    ['POST', `/api/operator/applications/${id}/status`, [operator]], ['GET', `/api/operator/documents/${id}`, [operator]],
    ['GET', '/api/staff/programs', [operator, admin]], ['PUT', '/api/staff/programs/NU-EXISTA', [operator, admin]], ['POST', '/api/staff/programs', [admin]],
    ['GET', '/api/admin/users', [admin]], ['POST', '/api/admin/users', [admin]], ['PUT', `/api/admin/users/${id}`, [admin]],
    ['GET', '/api/admin/document-types', [admin]], ['PUT', '/api/admin/document-types/cv', [admin]], ['GET', '/api/admin/audit', [admin]],
    ['GET', '/api/profile', [candidat]], ['PUT', '/api/profile/social', [candidat]], ['PUT', '/api/programs/PRG-UAIC-001/salvat', [candidat]], ['POST', '/api/password', [candidat, operator, admin]], ['GET', '/api/documents', [candidat]], ['GET', '/api/applications', [candidat]], ['GET', `/api/documents/${id}/fisier`, [candidat]],
  ];
  for (const [m, path, permis] of rute) {
    const body = m === 'GET' ? undefined : {};
    assert.equal((await as(null, m, path, body)).status, 401, `${m} ${path} fara login`);
    for (const sid of [candidat, operator, admin]) {
      const r = await as(sid, m, path, body);
      assert.equal(r.status === 403, !permis.includes(sid), `${m} ${path}: ${r.status}`);
    }
  }
});

test('ADMITERE-92: operatorul vede doar dosarele trimise la facultatea lui', async () => {
  const { sid, id } = await dosarAurora('op.dosar@exemplu.demo');
  const laUaic = await aplica(sid, 'PRG-UAIC-001');
  await trimite(sid, laUaic);
  const operator = await intra('operator@aurora.demo');
  const ciorna = await aplica(await candidatCuDosar('op.ciorna@exemplu.demo'), 'PRG-AUR-001');
  const { dosare } = (await as(operator, 'GET', '/api/operator/applications')).body;
  assert.ok(dosare.some((d) => d.id === id));
  assert.equal(dosare.some((d) => d.id === laUaic || d.id === ciorna), false);
  const d = await as(operator, 'GET', `/api/operator/applications/${id}`);
  assert.equal(d.body.candidat, 'Pop Ana');
  assert.equal(d.body.documente.length, 3);
  assert.equal((await fetch(`${base}/api/operator/documents/${d.body.documente[0].id}`, { headers: { Cookie: operator } })).status, 200);
  for (const alt of [laUaic, ciorna]) {
    assert.equal((await as(operator, 'GET', `/api/operator/applications/${alt}`)).status, 404);
    assert.equal((await status(operator, alt, 'În verificare')).status, 404);
  }
  // un document din biblioteca, netrimis la facultate
  await upload(sid, 'cv', PDF, 'cv.pdf');
  const cv = await row("SELECT d.current_version_id AS id FROM documents d JOIN users u ON u.id = d.owner_id WHERE u.email = $1 AND d.document_type_code = 'cv'", ['op.dosar@exemplu.demo']);
  assert.equal((await as(operator, 'GET', `/api/operator/documents/${cv.id}`)).status, 404);
});

test('ADMITERE-92: un operator fara facultate nu vede nimic', async () => {
  await dosarAurora('op.fara@exemplu.demo');
  await call('POST', '/api/register', cont('op.nou@exemplu.demo'));
  await db.query("UPDATE users SET role = 'operator' WHERE email = 'op.nou@exemplu.demo'");
  const sid = await intra('op.nou@exemplu.demo', 'parola123');
  assert.deepEqual((await as(sid, 'GET', '/api/operator/applications')).body.dosare, []);
  assert.deepEqual((await as(sid, 'GET', '/api/staff/programs')).body.programe, []);
});

test('ADMITERE-93: completari cerute, document inlocuit, trimis din nou, validat', async () => {
  const { sid, id } = await dosarAurora('op.flux@exemplu.demo');
  const operator = await intra('operator@aurora.demo');
  assert.equal((await status(operator, id, 'Validată')).status, 409);
  assert.equal((await status(operator, id, 'În verificare')).status, 200);
  assert.equal((await trimite(sid, id)).status, 409);
  const faraMotiv = await status(operator, id, 'Completări cerute');
  assert.equal(faraMotiv.status, 400);
  assert.ok(faraMotiv.body.erori.motiv);
  assert.equal((await status(operator, id, 'Completări cerute', 'Foaia matricolă nu se citește.')).status, 200);
  const a = (await as(sid, 'GET', '/api/applications')).body.candidaturi[0];
  assert.equal(a.motiv, 'Foaia matricolă nu se citește.');
  // profilul ramane blocat, doar documentele se schimba
  assert.equal((await as(sid, 'PUT', '/api/profile/studii', {})).status, 409);
  const doc = (await as(sid, 'GET', '/api/documents')).body.documente.find((d) => d.tip === 'transcript');
  await upload(sid, 'transcript', PNG, 'clar.png', doc.id);
  await db.query("UPDATE programs SET application_deadline = CURRENT_DATE - 1 WHERE code = 'PRG-AUR-001'");
  assert.equal((await trimite(sid, id)).status, 200);
  await db.query("UPDATE programs SET application_deadline = NULL WHERE code = 'PRG-AUR-001'");
  const d = (await as(operator, 'GET', `/api/operator/applications/${id}`)).body;
  assert.equal(d.status, 'Trimisă');
  assert.equal(d.motiv, null);
  assert.deepEqual(d.documente.filter((x) => x.nume === 'clar.png').map((x) => x.versiune), [2]);
  await status(operator, id, 'În verificare');
  const [r1, r2] = await Promise.all([status(operator, id, 'Validată'), status(operator, id, 'Respinsă', 'Motiv')]);
  assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);
});

test('ADMITERE-92: operatorul schimba doar termenul si starea programelor lui', async () => {
  await dosarAurora('op.program@exemplu.demo');
  const operator = await intra('operator@aurora.demo');
  assert.deepEqual([...new Set((await as(operator, 'GET', '/api/staff/programs')).body.programe.map((p) => p.universitate))], [AURORA[0]]);
  assert.equal((await as(operator, 'PUT', '/api/staff/programs/PRG-AUR-001', { termen: '2099-07-15', stare: 'Activ', denumire: 'Alt nume' })).status, 200);
  const p = await row("SELECT name, application_deadline::text AS termen FROM programs WHERE code = 'PRG-AUR-001'");
  assert.deepEqual(p, { name: 'Informatică', termen: '2099-07-15' });
  assert.equal((await as(operator, 'PUT', '/api/staff/programs/PRG-UAIC-001', { termen: '2099-07-15', stare: 'Activ' })).status, 404);
  assert.ok((await as(operator, 'PUT', '/api/staff/programs/PRG-AUR-001', { termen: '2026-02-31', stare: 'Activ' })).body.erori.termen);
  await as(operator, 'PUT', '/api/staff/programs/PRG-AUR-001', { termen: '', stare: 'Activ' });
});

test('ADMITERE-92: administratorul face conturi si le dezactiveaza', async () => {
  const admin = await intra('admin@aurora.demo');
  const nou = { email: 'secretar@aurora.demo', parola: 'parola123', rol: 'operator', universitate: AURORA[0], facultate: AURORA[1] };
  await as(admin, 'POST', '/api/staff/programs', aurora({ cod: 'PRG-AUR-001' }));
  assert.equal((await as(admin, 'POST', '/api/admin/users', { ...nou, rol: 'candidate' })).status, 400);
  assert.ok((await as(admin, 'POST', '/api/admin/users', { ...nou, facultate: 'Nu există' })).body.erori.facultate);
  assert.equal((await as(admin, 'POST', '/api/admin/users', nou)).status, 201);
  assert.ok((await as(admin, 'POST', '/api/admin/users', nou)).body.erori.email);
  const secretar = await intra(nou.email, nou.parola);
  assert.equal((await as(secretar, 'GET', '/api/operator/applications')).status, 200);
  const { conturi } = (await as(admin, 'GET', '/api/admin/users')).body;
  assert.equal(JSON.stringify(conturi).includes('scrypt'), false);
  const id = (email) => conturi.find((c) => c.email === email).id;
  assert.equal((await as(admin, 'PUT', `/api/admin/users/${id('admin@aurora.demo')}`, { activ: false })).status, 409);
  assert.equal((await as(admin, 'PUT', `/api/admin/users/${id(nou.email)}`, { activ: false })).status, 200);
  assert.equal((await as(secretar, 'GET', '/api/operator/applications')).status, 401);
  assert.equal((await as(null, 'POST', '/api/login', { email: nou.email, parola: nou.parola })).status, 403);
  assert.equal((await as(null, 'POST', '/api/login', { email: nou.email, parola: 'gresita123' })).status, 401);
});

test('ADMITERE-92: regula schimbata de administrator se aplica imediat si apare in jurnal', async () => {
  const admin = await intra('admin@aurora.demo');
  const sid = await candidatCuStudii('op.regula@exemplu.demo');
  const regula = (cerinta, maxMb) => as(admin, 'PUT', '/api/admin/document-types/cv', { cerinta, maxMb, activ: true });
  assert.equal((await regula('obligatoriu', 11)).status, 400);
  assert.equal((await regula('obligatoriu', 1)).status, 200);
  try {
    assert.ok((await as(sid, 'GET', '/api/documents')).body.lipsa.some((l) => l.tip === 'cv'));
    const mare = await upload(sid, 'cv', Buffer.concat([PDF, Buffer.alloc(1024 * 1024 + 1)]), 'mare.pdf');
    assert.equal(mare.status, 413);
    assert.equal(mare.body.eroare, 'Fișierul depășește 1 MB.');
  } finally { await regula('optional', 10); }
  const { jurnal } = (await as(admin, 'GET', '/api/admin/audit')).body;
  assert.equal(jurnal[0].actiune, 'Regulă modificată');
  assert.equal(jurnal[0].cine, 'admin@aurora.demo');
});

// ---------- ADMITERE-92: campurile din ecranele noi ----------
const contComplet = (email, extra) => ({ ...cont(email), lastName: 'Radu', firstName: 'Ioana', phone: '+40712345678', cnp: '2000000000000', ...extra });

test('ADMITERE-92: contul nou salveaza numele, telefonul si CNP-ul in profil', async () => {
  const r = await call('POST', '/api/register', contComplet('nou.gol@exemplu.demo', { lastName: '', firstName: 'A1', phone: '', cnp: '' }));
  assert.equal(r.status, 400);
  assert.deepEqual(r.body.erori, {
    lastName: 'Introdu numele.', firstName: 'Prenumele conține caractere nepermise.', phone: 'Introdu numărul de telefon.', cnp: 'Introdu CNP-ul.',
  });
  // daca trimite macar unul, le trimite pe toate
  assert.ok((await call('POST', '/api/register', { ...cont('nou.gol@exemplu.demo'), lastName: 'Radu' })).body.erori.cnp);
  for (const cnp of ['123', '20000000000001', 'abcdefghijklm']) assert.ok((await call('POST', '/api/register', contComplet('nou.gol@exemplu.demo', { cnp }))).body.erori.cnp);
  assert.equal((await call('POST', '/api/register', contComplet('nou.gol@exemplu.demo', { cnp: 2000000000000 }))).status, 400);
  assert.equal(await row('SELECT 1 FROM users WHERE email = $1', ['nou.gol@exemplu.demo']), undefined);
  assert.equal((await call('POST', '/api/register', contComplet('nou.plin@exemplu.demo', { birthDate: '2007-01-01' }))).status, 201);
  const p = (await as(await intra('nou.plin@exemplu.demo', 'parola123'), 'GET', '/api/profile')).body;
  assert.equal(p.pas, 1);
  const { lastName, firstName, phone, cnp, birthDate } = p.datePersonale;
  assert.deepEqual({ lastName, firstName, phone, cnp, birthDate }, { lastName: 'Radu', firstName: 'Ioana', phone: '+40712345678', cnp: '2000000000000', birthDate: null });
});

test('ADMITERE-92: judetul si actul de identitate', async () => {
  const sid = await candidatNou('act@exemplu.demo');
  const act = { addressLocality: 'Iași', addressStreet: 'Strada Exemplu 1', addressCounty: 'Iași', cnp: '2000000000000', idSeries: 'mz 123456', idIssuer: 'SPCLEP Iași', idExpiry: '2099-01-31' };
  let r = await as(sid, 'PUT', '/api/profile/date-personale', { cnp: '12', idSeries: 'MZ', idIssuer: 'X', idExpiry: '2099-02-31', addressCounty: 'X' });
  assert.deepEqual(Object.keys(r.body.erori).sort(), ['addressCounty', 'cnp', 'idExpiry', 'idIssuer', 'idSeries']);
  r = await as(sid, 'PUT', '/api/profile/date-personale', { idExpiry: '2020-01-01' });
  assert.equal(r.body.erori.idExpiry, 'Actul de identitate este expirat.');
  assert.equal((await as(sid, 'PUT', '/api/profile/date-personale', { ...personal, ...act, continua: true })).body.pas, 2);
  const d = (await as(sid, 'GET', '/api/profile')).body.datePersonale;
  for (const [k, v] of Object.entries({ ...act, idSeries: 'MZ 123456' })) assert.equal(d[k], v, k);
  // un act care expira dupa salvare nu redeschide pasul 1
  await db.query("UPDATE profiles SET id_expiry = '2020-01-01' WHERE user_id = (SELECT id FROM users WHERE email = 'act@exemplu.demo')");
  await as(sid, 'PUT', '/api/profile/studii', { ...studii, continua: true });
  assert.ok((await as(sid, 'POST', '/api/documents/verifica', {})).body.deCompletat.every((x) => x.pas === 3));
});

test('ADMITERE-92: studiile au niveluri, iar tara, profilul si situatia sunt optionale', async () => {
  const sid = await candidatNou('niveluri@exemplu.demo');
  await as(sid, 'PUT', '/api/profile/date-personale', { ...personal, continua: true });
  const scurt = { highSchool: 'Colegiul Exemplu', graduationYear: 2022, bacAverage: '8,75', continua: true };
  let r = await as(sid, 'PUT', '/api/profile/studii', { ...scurt, niveluri: { colegiu: { institutie: '', an: 2020, medie: null }, licenta: { institutie: 'UAIC', an: 1900, medie: 'abc' }, master: { institutie: 'UAIC', medie: 4.99 } } });
  assert.deepEqual(r.body.erori, {
    'colegiu.institutie': 'Introdu instituția.', 'licenta.an': 'Anul absolvirii nu este valid.',
    'licenta.medie': 'Media trebuie să fie între 5,00 și 10,00.', 'master.medie': 'Media trebuie să fie între 5,00 și 10,00.',
  });
  r = await as(sid, 'PUT', '/api/profile/studii', { ...scurt, niveluri: { colegiu: null, licenta: { institutie: ' UAIC ', an: 2025, medie: '9,10', altceva: 1 }, doctorat: {} } });
  assert.equal(r.body.pas, 3);
  const s = (await as(sid, 'GET', '/api/profile')).body.studii;
  assert.deepEqual(s.niveluri, { colegiu: null, licenta: { institutie: 'UAIC', an: 2025, medie: 9.1 }, master: null });
  assert.deepEqual([s.track, s.studyCountry, s.bacStatus], ['Altul', 'RO', 'Promovat']);
});

test('ADMITERE-92: situatia sociala se salveaza, nu blocheaza dosarul si o vede doar candidatul', async () => {
  const sid = await candidatNou('social@exemplu.demo');
  const pune = (b) => as(sid, 'PUT', '/api/profile/social', b);
  const social = async () => (await as(sid, 'GET', '/api/profile')).body.social;
  assert.deepEqual(await social(), { declarat: null, categorii: [] });
  assert.ok((await pune({ continua: true })).body.erori.declarat);
  assert.ok((await pune({ declarat: 'da', categorii: [] })).body.erori.declarat);
  assert.equal((await pune({ declarat: true, categorii: [], continua: false })).body.erori.categorii, 'Alege cel puțin o categorie.');
  for (const categorii of [['altceva'], 'orfan', null]) assert.equal((await pune({ declarat: true, categorii })).status, 400);
  const r = await pune({ declarat: true, categorii: ['orfan', 'rom', 'orfan'], continua: true });
  assert.deepEqual(r.body, { pas: 1 });
  assert.deepEqual(await social(), { declarat: true, categorii: ['orfan', 'rom'] });
  await as(sid, 'PUT', '/api/profile/date-personale', { ...personal, cnp: '2000000000000', idSeries: 'MZ 123456', continua: true });
  assert.deepEqual(await social(), { declarat: true, categorii: ['orfan', 'rom'] });
  await pune({ declarat: false, categorii: ['orfan'] });
  assert.deepEqual(await social(), { declarat: false, categorii: [] });

  // dosarul trimis: candidatura merge fara raspuns la situatia sociala, apoi totul e blocat
  const { sid: trimis, id } = await dosarAurora('social.trimis@exemplu.demo');
  assert.equal((await as(trimis, 'PUT', '/api/profile/social', { declarat: false })).status, 409);
  await db.query("UPDATE profiles SET cnp = '2111111111111', id_series = 'QX 987654', social_declared = TRUE, social_categories = '{dizabilitate}' WHERE user_id = (SELECT id FROM users WHERE email = 'social.trimis@exemplu.demo')");
  const operator = await intra('operator@aurora.demo');
  const admin = await intra('admin@aurora.demo');
  const raspunsuri = [await as(operator, 'GET', '/api/operator/applications'), await as(operator, 'GET', `/api/operator/applications/${id}`),
    await as(admin, 'GET', '/api/admin/users'), await as(admin, 'GET', '/api/staff/programs'), await as(admin, 'GET', '/api/admin/audit')];
  for (const x of raspunsuri) {
    assert.equal(x.status, 200);
    assert.doesNotMatch(JSON.stringify(x.body), /2111111111111|QX 987654|dizabilitate/);
  }
});

test('ADMITERE-92: programele au perioada, regulament si semnul de salvare al candidatului', async () => {
  const admin = await intra('admin@aurora.demo');
  const operator = await intra('operator@aurora.demo');
  await as(admin, 'POST', '/api/staff/programs', aurora({ cod: 'PRG-AUR-001' }));
  const pune = (sid, b) => as(sid, 'PUT', '/api/staff/programs/PRG-AUR-001', { termen: '2099-07-15', stare: 'Activ', ...b });
  const regulament = 'https://example.com/regulament.pdf';
  for (const gresit of ['javascript:alert(1)', 'ftp://example.com', 'https://', 'https://example.com/' + 'a'.repeat(500), 5]) assert.ok((await pune(operator, { regulament: gresit })).body.erori?.regulament, String(gresit).slice(0, 30));
  assert.ok((await pune(operator, { inscriereDeLa: '2099-02-31' })).body.erori.inscriereDeLa);
  assert.equal((await pune(operator, { inscriereDeLa: '2099-07-16' })).status, 400);
  assert.equal((await pune(operator, { inscriereDeLa: '2099-07-01', regulament })).status, 200);
  // formularul vechi, fara campurile noi, nu le sterge
  assert.equal((await pune(admin, aurora({ termen: '2099-07-15' }))).status, 200);
  assert.equal((await pune(operator, { termen: '2099-06-30' })).status, 400);

  const ana = await candidatCuDosar('semn.ana@exemplu.demo');
  const ion = await candidatCuStudii('semn.ion@exemplu.demo');
  const program = async (sid) => (await as(sid, 'GET', '/api/programs')).body.programe.find((p) => p.cod === 'PRG-AUR-001');
  const p = await program(ana);
  assert.deepEqual([p.forma, p.inscriereDeLa, p.termen, p.regulament, p.salvat, p.deschis], ['Învățământ cu frecvență', '2099-07-01', '2099-07-15', regulament, false, true]);
  const semn = (sid, salvat, cod = 'PRG-AUR-001') => as(sid, 'PUT', `/api/programs/${cod}/salvat`, { salvat });
  for (let i = 0; i < 2; i++) assert.deepEqual((await semn(ana, true)).body, { salvat: true });
  assert.equal((await program(ana)).salvat, true);
  assert.equal((await program(ion)).salvat, false);
  assert.equal((await semn(ana, false)).status, 200);
  assert.equal((await program(ana)).salvat, false);
  assert.equal((await semn(ana, 'da')).status, 400);
  assert.equal((await semn(ana, true, 'NU-EXISTA')).status, 404);

  // dosarul se poate pregati inainte, dar se trimite abia din prima zi
  const id = await aplica(ana, 'PRG-AUR-001');
  const r = await trimite(ana, id);
  assert.equal(r.status, 409);
  assert.equal(r.body.eroare, 'Înscrierea la acest program începe pe 01.07.2099.');
  assert.equal((await pune(operator, { termen: '', inscriereDeLa: '', regulament: '' })).status, 200);
  assert.equal((await trimite(ana, id)).status, 200);
  assert.equal((await program(ana)).regulament, null);
});

test('ADMITERE-92: candidatura cu optiuni, acorduri si cazare', async () => {
  const sid = await candidatCuStudii('optiuni@exemplu.demo');
  const pune = (b, program = 'PRG-UAIC-001') => as(sid, 'POST', '/api/applications', { program, acorduri: true, cazare: true, ...b });
  const doua = [{ prioritate: 2, finantare: 'Buget' }, { prioritate: 1, finantare: 'Taxă' }];
  for (const optiuni of [[], 'Buget', [null], [{ prioritate: 0, finantare: 'Buget' }], [{ prioritate: 1, finantare: 'Bursă' }], [{ prioritate: 1, finantare: 'Buget' }, { prioritate: 1, finantare: 'Taxă' }],
    [{ prioritate: 1, finantare: 'Buget' }, { prioritate: 2, finantare: 'Buget' }]]) assert.equal((await pune({ optiuni })).status, 400, JSON.stringify(optiuni));
  assert.equal((await pune({ optiuni: doua, acorduri: false })).body.eroare, 'Bifează toate acordurile obligatorii.');
  assert.equal((await pune({ optiuni: doua, cazare: 'da' })).status, 400);
  assert.equal((await pune({ optiuni: doua })).status, 201);
  assert.equal((await as(sid, 'POST', '/api/applications', { program: 'PRG-UAIC-002' })).status, 201);
  const [a, b] = (await as(sid, 'GET', '/api/applications')).body.candidaturi;
  assert.deepEqual([a.oras, a.limba, a.forma, a.finantare, a.optiuni, a.cazare], ['Iași', 'Română', 'IF (Învățământ cu frecvență)', 'Buget / Taxă', doua, true]);
  assert.deepEqual([b.optiuni, b.cazare], [[], false]);
  assert.ok((await row('SELECT agreed_at FROM applications WHERE id = $1', [a.id])).agreed_at);
});

test('ADMITERE-92: cel mult 3 specializari la o universitate si 3 universitati pe ciclu', async () => {
  const sid = await candidatCuStudii('limite@exemplu.demo');
  const pune = async (program) => (await as(sid, 'POST', '/api/applications', { program })).status;
  await as(await intra('admin@aurora.demo'), 'POST', '/api/staff/programs', aurora({ cod: 'PRG-AUR-001' }));
  // cererile simultane nu trec de limita
  const r = await Promise.all(['001', '002', '003', '005', '007'].map((x) => pune('PRG-UAIC-' + x)));
  assert.deepEqual(r.sort(), [201, 201, 201, 409, 409]);
  assert.equal(await pune('PRG-UAIC-004'), 201); // masterul se numara separat
  assert.equal(await pune('PRG-UBB-001'), 201);
  assert.equal(await pune('PRG-UB-001'), 201);
  assert.equal(await pune('PRG-AUR-001'), 409);
  assert.equal(await pune('PRG-UB-002'), 201);
});

test('ADMITERE-92: schimbarea parolei inchide celelalte sesiuni', async () => {
  const email = 'parola@exemplu.demo';
  const a = await candidatNou(email);
  const b = await intra(email, 'parola123');
  const schimba = (sid, parolaVeche, parola = 'parolaNoua1', confirmare = parola) => as(sid, 'POST', '/api/password', { parolaVeche, parola, confirmare });
  assert.deepEqual(Object.keys((await as(a, 'POST', '/api/password', {})).body.erori).sort(), ['confirmare', 'parola', 'parolaVeche']);
  assert.ok((await schimba(a, 'parola123', 'scurta')).body.erori.parola);
  assert.equal((await schimba(a, 'parola123', 'parolaNoua1', 'alta')).body.erori.confirmare, 'Parolele nu coincid.');
  assert.equal((await schimba(a, 'gresita123')).body.erori.parolaVeche, 'Parola actuală este incorectă.');
  assert.deepEqual((await schimba(a, 'parola123')).body, { mesaj: 'Parola a fost schimbată.' });
  assert.equal((await as(a, 'GET', '/api/me')).status, 200);
  assert.equal((await as(b, 'GET', '/api/me')).status, 401);
  assert.equal((await as(null, 'POST', '/api/login', { email, parola: 'parola123' })).status, 401);
  assert.ok(await intra(email, 'parolaNoua1'));
  // aceeasi limita ca la autentificare
  for (let i = 1; i <= 4; i++) assert.equal((await schimba(a, 'gresita123')).status, 400);
  assert.equal((await schimba(a, 'gresita123')).status, 429);
  assert.equal((await schimba(a, 'parolaNoua1', 'altaParola1')).status, 429);
  assert.equal((await as(null, 'POST', '/api/login', { email, parola: 'parolaNoua1' })).status, 429);
});

test('ADMITERE-92: schema se poate rula din nou peste date existente', async () => {
  const stare = async () => [await row('SELECT count(*)::int n, count(cnp)::int c FROM profiles'), await row("SELECT count(*)::int n FROM pg_constraint WHERE connamespace = 'public'::regnamespace")];
  const inainte = await stare();
  await (await openDb(URL_TEST)).end();
  assert.deepEqual(await stare(), inainte);
});

test('ADMITERE-75: pagina are metadata, iar imaginea linkului se deschide', async () => {
  const html = await (await fetch(base + '/')).text();
  assert.match(html, /property="og:image" content="https:\/\/roadmitere\.com\/og\.png"/);
  // pagina principala trimite spre aplicatie, care sta la /cont
  assert.match(html, /href="\/cont#cont-nou"/);
  assert.match(await (await fetch(base + '/cont')).text(), /id="v-login"/);
  const iconite = await fetch(base + '/figma/icoane.svg');
  assert.equal(iconite.headers.get('content-type'), 'image/svg+xml');
  // fiecare iconita ceruta in pagina exista in fisier
  const svg = await iconite.text();
  for (const [, nume] of (await (await fetch(base + '/cont')).text()).matchAll(/\bic\('([\w]+)'/g)) assert.ok(svg.includes(`id="${nume}"`), nume);
  for (const [, fisier, nume] of html.matchAll(/(\/figma\/[\w.-]+)(?:#(\w+))?/g)) {
    if (nume) assert.ok(svg.includes(`id="${nume}"`), nume);
    else assert.equal((await fetch(base + fisier)).status, 200, fisier);
  }
  assert.equal((await fetch(base + '/figma/lipsa.svg')).status, 404);
  const r = await fetch(base + '/og.png');
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await r.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
});
