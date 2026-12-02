# RoAdmitere

Platforma pentru admiterea la facultate: candidatul isi face cont, isi completeaza profilul si dosarul, apoi aplica la una sau mai multe universitati.

Proiect de echipa la disciplina Instrumente software pentru grupuri de lucru. Taskurile sunt in Jira, proiectul ADMITERE.

## Cerinte

- Node.js 22.13 sau mai nou (`node -v`)
- Git

## Cum pornesti proiectul

```
git clone https://github.com/savuxyz/admitere360.git
cd admitere360
npm start
```

Apoi deschizi http://localhost:3000. Pentru componentele PostgreSQL adaugate in ADMITERE-48, ruleaza mai intai `npm install` (dependinta `pg`). Opresti serverul cu Ctrl+C.

Teste: `npm test`

## Conturi demo

Parola pentru toate: `demo1234`

- Candidat: `ana@exemplu.demo`
- Operator Aurora: `operator@aurora.demo`
- Administrator Aurora: `admin@aurora.demo`

Datele se salveaza in `data/roadmitere.db`. Ca sa pornesti de la zero, stergi folderul `data`.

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

## ADMITERE-48: PostgreSQL (branch de structura date)

Pornirea serverului de login este in continuare responsabilitatea PR #2. Pentru baza de date:

1. Creeaza in pgAdmin o baza NOUA: `admitere360_v2` (fara a sterge `admitere360`).
2. `npm install` / Windows PowerShell: `npm.cmd install`.
3. Copiaza `.env.example` in `.env`, completeaza local `DATABASE_URL`. Nu trimite parola.
4. `npm run db:setup` / `npm.cmd run db:setup`.
5. `npm run db:seed` / `npm.cmd run db:seed`.
6. `npm test` / `npm.cmd test` (teste de modele, fara baza de date).
7. `npm run test:db` / `npm.cmd run test:db` (test cu baza de date).

Conturi demo rezervate pentru autentificarea din PR #2 (parola de demonstratie `demo1234`):
- candidat: `ana@exemplu.demo`
- operator: `operator@aurora.demo`
- administrator: `admin@aurora.demo`

Profiluri fictive suplimentare: `andrei.popescu@example.com`, `maria.ionescu@example.com`.
Scriptul de seed adauga conturile si profilurile in baza de date de demonstratie.
Pentru detalii tehnice: [docs/ADMITERE-48-structura-date.md](docs/ADMITERE-48-structura-date.md).
