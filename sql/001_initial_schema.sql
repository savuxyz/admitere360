-- ADMITERE-48 | PostgreSQL, model pentru cont, profil si educatie.
-- Script pentru o baza de date NOUA; nu sterge date si nu modifica autentificarea.
-- locked_until si expires_at folosesc epoch milliseconds (ca in PR #2).
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'candidate' CHECK (role IN ('candidate', 'operator', 'admin')),
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  failed_logins INTEGER NOT NULL DEFAULT 0 CHECK (failed_logins >= 0),
  locked_until BIGINT NOT NULL DEFAULT 0 CHECK (locked_until >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_ci_unique ON public.users (lower(email));

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  last_name VARCHAR(100),
  first_name VARCHAR(100),
  birth_date DATE,
  phone VARCHAR(20),
  county VARCHAR(50),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT profiles_last_name_nonblank CHECK (last_name IS NULL OR length(btrim(last_name)) > 0),
  CONSTRAINT profiles_first_name_nonblank CHECK (first_name IS NULL OR length(btrim(first_name)) > 0),
  CONSTRAINT profiles_birth_date_reasonable CHECK (birth_date IS NULL OR birth_date >= DATE '1900-01-01')
);

CREATE TABLE IF NOT EXISTS public.education (
  profile_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  high_school VARCHAR(150),
  graduation_year INTEGER CHECK (graduation_year BETWEEN 1950 AND 2100),
  bac_average NUMERIC(4,2) CHECK (bac_average BETWEEN 6.00 AND 10.00),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.sessions (
  token TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT sessions_expiry_positive CHECK (expires_at > 0)
);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON public.sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON public.sessions(expires_at);

CREATE OR REPLACE FUNCTION public.set_updated_at() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS profiles_updated_at_trigger ON public.profiles;
CREATE TRIGGER profiles_updated_at_trigger BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS education_updated_at_trigger ON public.education;
CREATE TRIGGER education_updated_at_trigger BEFORE UPDATE ON public.education
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
