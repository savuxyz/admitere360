// Completeaza conturile demo prin API, cu aceleasi verificari ca in interfata. Toate datele sunt fictive.
import http from 'node:http';
import { openDb, createApp, AURORA, DEMO_PASSWORD } from '../server.js';

// PDF de o pagina, cu textul dat (fara diacritice)
function pdf(text) {
  const desen = `BT /F1 20 Tf 60 760 Td (${text}) Tj 0 -32 Td /F1 12 Tf (Document fictiv, doar pentru demonstratie.) Tj ET`;
  const obiecte = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${desen.length} >>\nstream\n${desen}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const pozitii = obiecte.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${pozitii.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('')}`;
  return Buffer.from(`${out}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1');
}

const db = await openDb();
const server = http.createServer(createApp(db, { doarVizualizare: false })).listen(0, '127.0.0.1');
await new Promise((gata) => server.once('listening', gata));
let sid = '';
async function cere(method, path, body, headers = { 'Content-Type': 'application/json' }) {
  const r = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method, headers: { ...headers, Cookie: sid }, body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)),
  });
  const raspuns = await r.json();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${raspuns.eroare ?? JSON.stringify(raspuns)}`);
  return { raspuns, cookie: r.headers.get('set-cookie')?.split(';')[0] };
}

const intra = async (email) => { sid = ''; sid = (await cere('POST', '/api/login', { email, parola: DEMO_PASSWORD })).cookie; };
const areCandidatura = async (cod) => (await cere('GET', '/api/applications')).raspuns.candidaturi.some((a) => a.program === cod);
// doua optiuni la fiecare program: intai bugetul, apoi taxa
const ciorna = async (cod, cazare = false) => (await cere('POST', '/api/applications', {
  program: cod, optiuni: [{ prioritate: 1, finantare: 'Buget' }, { prioritate: 2, finantare: 'Taxă' }], acorduri: true, cazare,
})).raspuns;
async function aplica(cod) {
  const { id } = await ciorna(cod);
  await cere('POST', `/api/applications/${id}/trimite`, {});
  return id;
}

async function candidat() {
  await cere('PUT', '/api/profile/date-personale', {
    lastName: 'Popescu', firstName: 'Ana', birthDate: '2007-04-12', citizenship: 'RO', phone: '+40700000000',
    addressLocality: 'Iași', addressCounty: 'Iași', addressStreet: 'Strada Exemplu 1',
    cnp: '6000000000000', idSeries: 'XX 000000', idIssuer: 'SPCLEP Exemplu', idExpiry: '2035-04-12', continua: true,
  });
  await cere('PUT', '/api/profile/studii', {
    studyCountry: 'RO', highSchool: 'Colegiul Exemplu', graduationYear: 2026, track: 'Matematică-informatică',
    bacStatus: 'Promovat', bacAverage: '8,75', studiedAbroad: false, continua: true,
  });
  await cere('PUT', '/api/profile/social', { declarat: true, categorii: ['familie_numeroasa'], continua: true });
  for (const [tip, nume, text] of [
    ['identity_card', 'carte-identitate.pdf', 'Carte de identitate'],
    ['high_school_diploma', 'diploma-bac.pdf', 'Diploma de bacalaureat'],
    ['transcript', 'foaie-matricola.pdf', 'Foaie matricola'],
  ]) await cere('POST', `/api/documents?tip=${tip}`, pdf(text), { 'Content-Type': 'application/pdf', 'X-File-Name': nume });
  await cere('POST', '/api/documents/verifica', {});
  for (const cod of ['PRG-UAIC-001', 'PRG-UBB-001']) await aplica(cod);
  // la master lipseste diploma de licenta, deci ramane ciorna
  await ciorna('PRG-UAIC-004', true);
  for (const cod of ['PRG-UAIC-001', 'PRG-UB-001']) await cere('PUT', `/api/programs/${cod}/salvat`, { salvat: true });
}

// universitatea fictiva la care lucreaza operatorul demo
async function aurora() {
  await intra('admin@aurora.demo');
  const existente = (await cere('GET', '/api/staff/programs')).raspuns.programe.map((p) => p.cod);
  for (const [cod, denumire, limba, extra] of [['PRG-AUR-001', 'Informatică', 'Română'], ['PRG-AUR-002', 'Informatică aplicată', 'Engleză'],
    // perioada si regulament completate, ca sa se vada pe cardul programului
    ['PRG-AUR-003', 'Securitate informatică', 'Română', { inscriereDeLa: '2027-07-12', termen: '2027-07-23', regulament: 'https://example.com/regulament' }]]) {
    if (existente.includes(cod)) continue;
    await cere('POST', '/api/staff/programs', {
      cod, denumire, limba, universitate: AURORA[0], facultate: AURORA[1], oras: 'Cluj-Napoca', domeniu: 'Informatică', ciclu: 'Licență', durata: 3,
      forma: 'Învățământ cu frecvență', finantare: 'Buget / Taxă', an: '2026-2027', termen: '', stare: 'Activ', ...extra,
    });
  }
  await intra('ana@exemplu.demo');
  if (await areCandidatura('PRG-AUR-001')) return;
  await aplica('PRG-AUR-001');
  const id = await aplica('PRG-AUR-002');
  await intra('operator@aurora.demo');
  const status = (nou, motiv) => cere('POST', `/api/operator/applications/${id}/status`, { status: nou, motiv });
  await status('În verificare');
  await status('Completări cerute', 'Foaia matricolă nu se citește bine. Te rugăm să o încarci din nou.');
}

try {
  await intra('ana@exemplu.demo');
  if (!await areCandidatura('PRG-UAIC-001')) await candidat();
  await aurora();
  await cere('POST', '/api/logout', {});
  console.log('Conturile demo au date.');
} finally {
  server.close();
  await db.end();
}
