-- ADMITERE-88/91 | Programele de studii si candidaturile.
-- Programele sunt setul demonstrativ din ADMITERE-88 (coloanele 1-13; sursa si observatiile raman in fisierul de acolo).
-- Se ruleaza la fiecare pornire: nu sterge si nu modifica date existente.
CREATE TABLE IF NOT EXISTS public.programs (
  code VARCHAR(20) PRIMARY KEY,
  university VARCHAR(150) NOT NULL,
  city VARCHAR(60) NOT NULL,
  faculty VARCHAR(150) NOT NULL,
  domain VARCHAR(150) NOT NULL,
  name VARCHAR(150) NOT NULL,
  cycle VARCHAR(20) NOT NULL CHECK (cycle IN ('Licență', 'Master', 'Doctorat')),
  duration_years SMALLINT NOT NULL CHECK (duration_years BETWEEN 1 AND 6),
  study_form VARCHAR(50) NOT NULL,
  language VARCHAR(30) NOT NULL,
  funding VARCHAR(30) NOT NULL,
  academic_year VARCHAR(9) NOT NULL,
  status VARCHAR(25) NOT NULL DEFAULT 'Activ',
  -- NULL = fara termen stabilit
  application_deadline DATE
);

INSERT INTO public.programs (code, university, city, faculty, domain, name, cycle, duration_years, study_form, language, funding, academic_year, status) VALUES
  ('PRG-UAIC-001', 'Universitatea „Alexandru Ioan Cuza” din Iași', 'Iași', 'Facultatea de Economie și Administrarea Afacerilor', 'Cibernetică, statistică și informatică economică', 'Informatică economică', 'Licență', 3, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UAIC-002', 'Universitatea „Alexandru Ioan Cuza” din Iași', 'Iași', 'Facultatea de Economie și Administrarea Afacerilor', 'Finanțe', 'Finanțe și bănci', 'Licență', 3, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UAIC-003', 'Universitatea „Alexandru Ioan Cuza” din Iași', 'Iași', 'Facultatea de Economie și Administrarea Afacerilor', 'Contabilitate', 'Contabilitate și informatică de gestiune', 'Licență', 3, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UAIC-004', 'Universitatea „Alexandru Ioan Cuza” din Iași', 'Iași', 'Facultatea de Economie și Administrarea Afacerilor', 'Informatică economică', 'Sisteme informaționale pentru afaceri', 'Master', 2, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UAIC-005', 'Universitatea „Alexandru Ioan Cuza” din Iași', 'Iași', 'Facultatea de Informatică', 'Informatică', 'Informatică', 'Licență', 3, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UAIC-006', 'Universitatea „Alexandru Ioan Cuza” din Iași', 'Iași', 'Facultatea de Informatică', 'Informatică', 'Ingineria sistemelor software', 'Master', 2, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UAIC-007', 'Universitatea „Alexandru Ioan Cuza” din Iași', 'Iași', 'Facultatea de Drept', 'Drept', 'Drept', 'Licență', 4, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UAIC-008', 'Universitatea „Alexandru Ioan Cuza” din Iași', 'Iași', 'Facultatea de Drept', 'Drept', 'Drept european', 'Master', 2, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UBB-001', 'Universitatea Babeș-Bolyai din Cluj-Napoca', 'Cluj-Napoca', 'Facultatea de Științe Economice și Gestiunea Afacerilor', 'Cibernetică, statistică și informatică economică', 'Informatică economică', 'Licență', 3, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UBB-002', 'Universitatea Babeș-Bolyai din Cluj-Napoca', 'Cluj-Napoca', 'Facultatea de Științe Economice și Gestiunea Afacerilor', 'Finanțe', 'Finanțe și bănci', 'Licență', 3, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UBB-003', 'Universitatea Babeș-Bolyai din Cluj-Napoca', 'Cluj-Napoca', 'Facultatea de Științe Economice și Gestiunea Afacerilor', 'Contabilitate', 'Contabilitate și informatică de gestiune', 'Licență', 3, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UBB-004', 'Universitatea Babeș-Bolyai din Cluj-Napoca', 'Cluj-Napoca', 'Facultatea de Matematică și Informatică', 'Informatică', 'Informatică', 'Licență', 3, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UBB-005', 'Universitatea Babeș-Bolyai din Cluj-Napoca', 'Cluj-Napoca', 'Facultatea de Matematică și Informatică', 'Informatică', 'Informatică (în limba engleză)', 'Licență', 3, 'IF (Învățământ cu frecvență)', 'Engleză', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UBB-006', 'Universitatea Babeș-Bolyai din Cluj-Napoca', 'Cluj-Napoca', 'Facultatea de Matematică și Informatică', 'Informatică', 'Inteligență artificială', 'Master', 2, 'IF (Învățământ cu frecvență)', 'Engleză', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UB-001', 'Universitatea din București', 'București', 'Facultatea de Matematică și Informatică', 'Informatică', 'Informatică', 'Licență', 3, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UB-002', 'Universitatea din București', 'București', 'Facultatea de Matematică și Informatică', 'Calculatoare și tehnologia informației', 'Calculatoare și tehnologia informației', 'Licență', 4, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UB-003', 'Universitatea din București', 'București', 'Facultatea de Administrație și Afaceri', 'Administrarea afacerilor', 'Administrarea afacerilor', 'Licență', 3, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ'),
  ('PRG-UB-004', 'Universitatea din București', 'București', 'Facultatea de Administrație și Afaceri', 'Cibernetică, statistică și informatică economică', 'Cibernetică economică', 'Licență', 3, 'IF (Învățământ cu frecvență)', 'Română', 'Buget / Taxă', '2026-2027', 'Activ')
ON CONFLICT (code) DO NOTHING;
