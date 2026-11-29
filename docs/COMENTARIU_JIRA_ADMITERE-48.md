# Text propus pentru comentariul Jira ADMITERE-48 (dupa testare si PR)

Am adaptat structura datelor pentru PostgreSQL conform deciziei din comentariul ADMITERE-48:
`users`, `profiles`, `education`, `sessions`, cu denumiri de tabele si coloane in engleza.

- Profilul poate fi completat partial; `user_id` este unic si referentiaza `users.id`.
- Datele educationale sunt separate de datele personale.
- Coloanele cerute pentru autentificare sunt pregatite, fara modificarea rutelor de login.
- Configurarea conexiunii este prin `DATABASE_URL` din `.env` local; in repository doar `.env.example`.
- Au fost pregatite conturile demo si doua profiluri fictive, plus testele unitare/de integrare.

**Validare locala:** [completati cu rezultatul real din VS Code + PostgreSQL]
**Pull Request:** [link dupa publicare]

ADMITERE-100 va fi inchis separat dupa integrarea autentificarii reale cu PostgreSQL.
