-- ADMITERE-92 | Campurile cerute de ecranele noi ale candidatului.
-- Ca 003 si 004: se ruleaza la fiecare pornire si nu sterge date existente.
-- CNP-ul, actul de identitate si situatia sociala sunt date sensibile: le citeste doar ruta proprietarului, GET /api/profile.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS address_county VARCHAR(50);
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS cnp VARCHAR(13);
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS id_series VARCHAR(20);
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS id_issuer VARCHAR(100);
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS id_expiry DATE;
-- NULL = candidatul nu a raspuns inca
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS social_declared BOOLEAN;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS social_categories TEXT[] NOT NULL DEFAULT '{}';

-- { colegiu, licenta, master }, fiecare null sau { institutie, an, medie }
ALTER TABLE public.education ADD COLUMN IF NOT EXISTS levels JSONB;

-- perioada de inscriere = application_start .. application_deadline; NULL = fara limita
ALTER TABLE public.programs ADD COLUMN IF NOT EXISTS application_start DATE;
ALTER TABLE public.programs ADD COLUMN IF NOT EXISTS regulation_url VARCHAR(500);
ALTER TABLE public.programs DROP CONSTRAINT IF EXISTS programs_period_check;
ALTER TABLE public.programs ADD CONSTRAINT programs_period_check CHECK (application_start <= application_deadline);

-- programele pastrate de candidat
CREATE TABLE IF NOT EXISTS public.saved_programs (
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  program_code VARCHAR(20) NOT NULL REFERENCES public.programs(code) ON DELETE CASCADE,
  PRIMARY KEY (user_id, program_code)
);

-- optiunile de finantare, in ordinea aleasa: [{ prioritate, finantare }]
ALTER TABLE public.applications ADD COLUMN IF NOT EXISTS options JSONB NOT NULL DEFAULT '[]';
ALTER TABLE public.applications ADD COLUMN IF NOT EXISTS needs_housing BOOLEAN NOT NULL DEFAULT FALSE;
-- cand a bifat acordurile obligatorii; NULL la candidaturile vechi
ALTER TABLE public.applications ADD COLUMN IF NOT EXISTS agreed_at TIMESTAMPTZ;
