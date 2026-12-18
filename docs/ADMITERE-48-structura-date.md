# ADMITERE-48 — Structura PostgreSQL cont, profil si educatie

Numele tabelelor si coloanelor sunt cele din ADMITERE-63 sectiunea 7. Structura e compatibila cu autentificarea de pe branch-ul ADMITERE-49-autentificare.

## Tabele si relatii

- `users`: UUID `id`, `email`, `password_hash`, `role`, `email_verified`, `failed_logins`, `locked_until`, `created_at`.
- `profiles`: UUID `id`, `user_id` unic si cheie externa catre `users`, `last_name`, `first_name`, `birth_date`, `citizenship` (cod de tara, ex. `RO`), `phone`, `address_locality`, `address_street`, `current_step` (1-3), `is_complete`, timestampuri. Campurile din formular sunt optionale (profil partial); `current_step` si `is_complete` le seteaza serverul.
- `education`: `user_id` cheie primara si externa catre `users`, `study_country`, `high_school`, `graduation_year` (1990..anul curent + 1), `track` (profilul), `bac_status`, `bac_average` (6-10, obligatorie doar daca a promovat, verificat in API), `studied_abroad`, timestampuri.
- `sessions`: `token`, `user_id`, `expires_at` si `created_at`.

Relatii: `users` 1 la 0..1 `profiles`; `users` 1 la 0..1 `education`; `users` 1 la N `sessions`. Termenele si candidaturile vor fi tabele separate.

Coloanele adaugate pentru ecranele noi (judet, CNP, act de identitate, situatie sociala, niveluri de studii) sunt in `sql/005_figma.sql`.

`locked_until` si `expires_at` folosesc **BIGINT in milisecunde de la epoch**, pentru a permite refolosirea logicii de timp din PR #2. `email_verified` este BOOLEAN in PostgreSQL (nu INTEGER ca in SQLite).

## Instalare locala (VS Code, Windows)

1. Creati o baza noua `admitere360_v2` in pgAdmin; nu stergeti baza veche `admitere360`.
2. In radacina proiectului: `npm.cmd install`.
3. `Copy-Item .env.example .env`, apoi in `.env` introduceti parola **doar local** in `DATABASE_URL` (codificati URL caracterele speciale din parola).
4. `npm.cmd run db:setup` — creeaza schema.
5. `npm.cmd run db:seed` — creeaza cele trei conturi demo mentionate in README-ul PR #2 si profilurile fictive Andrei / Maria.
6. `npm.cmd run test:db` — verificari INSERT, SELECT/JOIN, UPDATE, UNIQUE/FK, ROLLBACK.

Nu incarcati `.env`, parole reale, fisiere `.db` ori date personale reale in GitHub.

## Integrare de catre colegii responsabili

Autentificarea (ADMITERE-49, `server.js`) foloseste aceasta schema prin `pg`: la pornire ruleaza `sql/001_initial_schema.sql` si creeaza conturile demo daca lipsesc. Pentru ADMITERE-50 se poate reutiliza functia `getProfileByUserId` din `src/db/postgres.js` dupa verificarea sesiunii pe server. ADMITERE-100 necesita testare autentificata prin API dupa integrare.

Scriptul SQL foloseste `CREATE TABLE IF NOT EXISTS`; acesta **nu migreaza** tabelele existente cu coloane romanesti. Testati intai intr-o baza noua. Doar dupa validare se decide impreuna cu echipa migratia datelor existente.
