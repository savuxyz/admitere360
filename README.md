# RoAdmitere

Platforma pentru admiterea la facultate: candidatul isi face cont, isi completeaza profilul si dosarul, apoi aplica la una sau mai multe universitati.

Proiect de echipa la disciplina Instrumente software pentru grupuri de lucru. Taskurile sunt in Jira, proiectul ADMITERE.

## Cerinte

- Node.js 22.13 sau mai nou (`node -v`)
- PostgreSQL 14 sau mai nou (pe Windows cu pgAdmin, pe Mac `brew install postgresql`)
- Git

## Cum pornesti proiectul

1. Clonezi repo-ul si instalezi dependintele (doar `pg`):
   ```
   git clone https://github.com/savuxyz/admitere360.git
   cd admitere360
   npm install
   ```
2. Creezi doua baze goale: `admitere360_v2` (pentru aplicatie) si `admitere360_test` (pentru teste, se goleste la fiecare rulare). In pgAdmin: Databases → Create, sau din terminal `createdb admitere360_v2` si `createdb admitere360_test`.
3. Copiezi `.env.example` in `.env` si scrii parola ta de PostgreSQL in cele doua adrese. `.env` nu se urca pe GitHub.
4. `npm start`, apoi deschizi http://localhost:3000. La prima pornire se creeaza singure tabelele si conturile demo. Opresti serverul cu Ctrl+C.

Pagina principala (`/`) este `public/acasa.html`, iar aplicatia (`/cont`) este `public/index.html`. Interfata candidatului urmeaza ecranele de 402px din Figma; iconitele, imaginile si fontul exportate de acolo sunt in `public/figma/` si se servesc la `/figma/...`.

Alt port: `PORT=3001 npm start`. Teste: `npm test`. Pe Windows in PowerShell scrii `npm.cmd` in loc de `npm`.

Optional: `npm run db:seed` adauga si doua profiluri fictive complete (`andrei.popescu@example.com`, `maria.ionescu@example.com`), iar `npm run test:db` verifica structura bazei. Detalii despre tabele: [docs/ADMITERE-48-structura-date.md](docs/ADMITERE-48-structura-date.md).

## Conturi demo

Parola pentru toate: `demo1234`

- Candidat: `ana@exemplu.demo`
- Operator Aurora: `operator@aurora.demo`
- Administrator Aurora: `admin@aurora.demo`

`npm run db:demo` completeaza contul de candidat cu profil, documente si candidaturi fictive si adauga programele universitatii fictive Aurora, la care lucreaza operatorul demo. Se poate rula de mai multe ori.

Cu `DOAR_VIZUALIZARE=1` merg doar autentificarea si citirea; conturile noi si orice modificare primesc 403.

Ca sa pornesti de la zero, stergi baza `admitere360_v2`, o creezi din nou goala si pornesti iar serverul.

## API (pentru interfata, ADMITERE-71)

Toate cererile si raspunsurile sunt JSON. Sesiunea e in cookie, deci din browser nu trebuie trimis nimic in plus. Erorile pe campuri vin ca `{ "eroare": "...", "erori": { "camp": "mesaj" } }`, cu mesajele din ADMITERE-63.

| Ruta | Ce face |
|---|---|
| `POST /api/register` | `{ email, parola, confirmare, termeni: true }` → 201 |
| `POST /api/login` | `{ email, parola, remember? }` → `{ rol }` (`candidate`, `operator`, `admin`); `remember: false` folosește un cookie de sesiune, iar valoarea omisă sau `true` păstrează cookie-ul 7 zile |
| `POST /api/logout` | inchide sesiunea |
| `GET /api/me` | `{ email, rol }` sau 401 |
| `GET /api/profile` | doar candidat: `{ pas, complet, email, datePersonale, studii }`; `pas` = primul pas necompletat (1-3) |
| `PUT /api/profile/date-personale` | pasul 1: `{ lastName, firstName, birthDate (aaaa-ll-zz), citizenship (ex. RO), phone (+40...), addressLocality, addressStreet, continua }` |
| `PUT /api/profile/studii` | pasul 2, dupa pasul 1: `{ studyCountry, highSchool, graduationYear, track, bacStatus, bacAverage (ex. 8,75), studiedAbroad, continua }` |

`continua: false` = butonul „Salveaza si continua mai tarziu” (campurile lipsa sunt permise, raspunsul are `mesaj`). `continua: true` = „Continua la ...” (cere tot ce e obligatoriu si trece la pasul urmator). Valorile pentru `track`: Matematică-informatică, Științe ale naturii, Filologie, Științe sociale, Tehnologic, Vocațional, Altul; pentru `bacStatus`: Promovat, Nepromovat, În curs.

### Documente (ADMITERE-87)

Pasul 3 din profil. Tipurile de documente, regulile si mesajele sunt din ADMITERE-63 sect. 4.3 si ADMITERE-65. Se pot incarca doar dupa pasii 1 si 2.

| Ruta | Ce face |
|---|---|
| `GET /api/documents` | `{ tipuri, documente, lipsa, complet }`: catalogul (17 tipuri), documentele candidatului si ce documente obligatorii lipsesc |
| `POST /api/documents?tip=identity_card` | corpul cererii este fisierul, cu antetul `X-File-Name` (numele, cu `encodeURIComponent`) → 201 |
| `PUT /api/documents/:id` | inlocuieste fisierul; se face o versiune noua, cea veche ramane in istoric |
| `DELETE /api/documents/:id` | sterge documentul si fisierele lui |
| `GET /api/documents/:id/fisier` | deschide fisierul, doar pentru proprietar |
| `POST /api/documents/verifica` | butonul „Verifică dosarul de bază”: `{ eroare: "Mai ai de completat:", deCompletat }` sau dosarul devine complet |

Se accepta doar PDF, JPG si PNG de cel mult 10 MB; tipul se verifica pe server dupa continutul fisierului, nu dupa extensie. Fisierele se salveaza in `storage/documents/` (sau in folderul din `DOCUMENTS_DIR`), sub nume aleatoare; folderul nu se urca pe GitHub.

### Candidaturi (ADMITERE-91)

| Ruta | Ce face |
|---|---|
| `GET /api/programs` | programele active din ADMITERE-88, cu `aplicat` si `deschis` |
| `GET /api/applications` | candidaturile mele; la ciorne, `deCompletat` spune ce lipseste |
| `POST /api/applications` | `{ program: "PRG-UAIC-001" }` → 201, ciorna; una singura pe program |
| `POST /api/applications/:id/trimite` | verifica din nou dosarul si termenul, apoi trece in `Trimisă` |
| `DELETE /api/applications/:id` | sterge o ciorna |

Dupa prima trimitere profilul nu se mai poate modifica, iar documentele trimise nu se mai pot sterge. La master se cere diploma de licenta. Termenul unui program e in `programs.application_deadline`; gol = fara termen.

### Operator si administrator (ADMITERE-92, 93)

Drepturile sunt cele din matricea de la ADMITERE-53. Operatorul = personalul unei facultati; facultatea vine din cont, nu din cerere. Administratorul nu are acces la profiluri, dosare si documente.

| Ruta | Cine | Ce face |
|---|---|---|
| `GET /api/operator/applications` (si `/:id`) | operator | dosarele trimise la facultatea lui |
| `POST /api/operator/applications/:id/status` | operator | `{ status, motiv }`: Trimisă → În verificare → Completări cerute / Validată / Respinsă |
| `GET /api/operator/documents/:id` | operator | un document trimis la facultatea lui |
| `GET`, `PUT /api/staff/programs` | operator, admin | operatorul schimba doar termenul si starea programelor lui |
| `POST /api/staff/programs` | admin | program nou |
| `GET`, `POST`, `PUT /api/admin/users` | admin | conturi de personal, activare si dezactivare |
| `GET`, `PUT /api/admin/document-types` | admin | ce documente se cer si marimea maxima |
| `GET /api/admin/audit` | admin | jurnalul, doar citire |

La `Completări cerute` candidatul inlocuieste documentele si trimite din nou; profilul ramane blocat.

## Cum lucram

1. Iei un task din Jira si il muti in In curs.
2. Faci un branch nou din `main`, cu cheia taskului in nume:
   `git checkout -b ADMITERE-49-autentificare`
3. Faci modificarile. Fiecare commit incepe cu cheia taskului:
   `git commit -m "ADMITERE-49: pagina de login"`
4. Urci branch-ul (`git push -u origin ADMITERE-49-autentificare`) si deschizi un Pull Request.
5. Un coleg verifica PR-ul si il aproba, apoi se face merge in `main`.
6. Muti taskul in Done si pui linkul PR-ului in comentariu.

## Reguli

- Nu lucram direct pe `main`.
- Nu punem in repository parole, chei, fisiere `.env` sau baze de date.
- Folosim doar date fictive (ex. `ana@exemplu.demo`).
