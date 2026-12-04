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

Alt port: `PORT=3001 npm start`. Teste: `npm test`. Pe Windows in PowerShell scrii `npm.cmd` in loc de `npm`.

Optional: `npm run db:seed` adauga si doua profiluri fictive complete (`andrei.popescu@example.com`, `maria.ionescu@example.com`), iar `npm run test:db` verifica structura bazei. Detalii despre tabele: [docs/ADMITERE-48-structura-date.md](docs/ADMITERE-48-structura-date.md).

## Conturi demo

Parola pentru toate: `demo1234`

- Candidat: `ana@exemplu.demo`
- Operator Aurora: `operator@aurora.demo`
- Administrator Aurora: `admin@aurora.demo`

Ca sa pornesti de la zero, stergi baza `admitere360_v2`, o creezi din nou goala si pornesti iar serverul.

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
