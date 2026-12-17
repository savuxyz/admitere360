-- ADMITERE-92 | Panourile pentru operator si administrator (matricea de acces din ADMITERE-53).
-- Operatorul din cod = „personal institutie” din matrice; vede doar facultatea din contul lui.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS university VARCHAR(150);
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS faculty VARCHAR(150);
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;

-- motivul scris de operator la completari sau respingere
ALTER TABLE public.applications ADD COLUMN IF NOT EXISTS status_note VARCHAR(500);
ALTER TABLE public.applications DROP CONSTRAINT IF EXISTS applications_status_check;
ALTER TABLE public.applications ADD CONSTRAINT applications_status_check
  CHECK (status IN ('Ciornă', 'Trimisă', 'În verificare', 'Completări cerute', 'Validată', 'Respinsă'));
ALTER TABLE public.applications DROP CONSTRAINT IF EXISTS applications_check;
ALTER TABLE public.applications ADD CONSTRAINT applications_check CHECK ((status = 'Ciornă') = (submitted_at IS NULL));
CREATE INDEX IF NOT EXISTS applications_program_idx ON public.applications (program_code);

-- cine, ce, cand, la ce dosar; aplicatia doar adauga si citeste
CREATE TABLE IF NOT EXISTS public.audit_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_email VARCHAR(255) NOT NULL,
  actor_role TEXT NOT NULL,
  action VARCHAR(80) NOT NULL,
  target VARCHAR(300) NOT NULL DEFAULT ''
);
