// Completeaza contul demo de candidat prin API, cu aceleasi verificari ca in interfata. Toate datele sunt fictive.
import http from 'node:http';
import { openDb, createApp, DEMO_PASSWORD } from '../server.js';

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

try {
  sid = (await cere('POST', '/api/login', { email: 'ana@exemplu.demo', parola: DEMO_PASSWORD })).cookie;
  if ((await cere('GET', '/api/applications')).raspuns.candidaturi.length) {
    console.log('Contul demo are deja date, nu schimb nimic.');
  } else {
    await cere('PUT', '/api/profile/date-personale', {
      lastName: 'Popescu', firstName: 'Ana', birthDate: '2007-04-12', citizenship: 'RO', phone: '+40700000000',
      addressLocality: 'Iași', addressStreet: 'Strada Exemplu 1', continua: true,
    });
    await cere('PUT', '/api/profile/studii', {
      studyCountry: 'RO', highSchool: 'Colegiul Exemplu', graduationYear: 2026, track: 'Matematică-informatică',
      bacStatus: 'Promovat', bacAverage: '8,75', studiedAbroad: false, continua: true,
    });
    for (const [tip, nume, text] of [
      ['identity_card', 'carte-identitate.pdf', 'Carte de identitate'],
      ['high_school_diploma', 'diploma-bac.pdf', 'Diploma de bacalaureat'],
      ['transcript', 'foaie-matricola.pdf', 'Foaie matricola'],
    ]) await cere('POST', `/api/documents?tip=${tip}`, pdf(text), { 'Content-Type': 'application/pdf', 'X-File-Name': nume });
    await cere('POST', '/api/documents/verifica', {});
    for (const program of ['PRG-UAIC-001', 'PRG-UBB-001']) {
      const { id } = (await cere('POST', '/api/applications', { program })).raspuns;
      await cere('POST', `/api/applications/${id}/trimite`, {});
    }
    // la master lipseste diploma de licenta, deci ramane ciorna
    await cere('POST', '/api/applications', { program: 'PRG-UAIC-004' });
    console.log('Contul ana@exemplu.demo are profil, documente si candidaturi.');
  }
  await cere('POST', '/api/logout', {});
} finally {
  server.close();
  await db.end();
}
