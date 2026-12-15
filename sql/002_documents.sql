-- ADMITERE-87 | Documentele din dosarul digital al candidatului.
-- Catalogul, campurile si statusurile vin din ADMITERE-65 (sect. 5, 8, 9); mesajele din ADMITERE-63 sect. 4.3.
-- Ca 001: doar CREATE ... IF NOT EXISTS, nu sterge si nu modifica date existente.
-- Fisierele stau pe disc, intr-un folder privat (DOCUMENTS_DIR, implicit storage/documents), sub un nume aleator;
-- in baza se pastreaza doar metadatele.

-- catalogul tipurilor de documente (ADMITERE-65 sect. 5.3)
-- requirement = valoarea implicita pentru licenta din matricea 5.2; programele o vor putea suprascrie (ADMITERE-88/89)
-- alternative_group: documentele din acelasi grup se inlocuiesc unul pe altul (diploma SAU adeverinta de absolvire)
CREATE TABLE IF NOT EXISTS public.document_types (
  code VARCHAR(40) PRIMARY KEY,
  label_ro VARCHAR(120) NOT NULL,
  category VARCHAR(20) NOT NULL CHECK (category IN ('identitate', 'studii', 'competente', 'candidatura', 'administrativ', 'special', 'altele')),
  description TEXT NOT NULL DEFAULT '',
  allowed_formats TEXT[] NOT NULL DEFAULT ARRAY['application/pdf', 'image/jpeg', 'image/png'],
  max_size_mb SMALLINT NOT NULL DEFAULT 10 CHECK (max_size_mb BETWEEN 1 AND 50),
  max_files SMALLINT NOT NULL DEFAULT 1 CHECK (max_files BETWEEN 1 AND 20),
  requirement VARCHAR(12) NOT NULL DEFAULT 'optional' CHECK (requirement IN ('obligatoriu', 'conditionat', 'optional')),
  alternative_group VARCHAR(40),
  has_expiry BOOLEAN NOT NULL DEFAULT FALSE,
  is_sensitive BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order SMALLINT NOT NULL DEFAULT 0
);

-- cele 17 tipuri din ADMITERE-65 sect. 5.1; ON CONFLICT DO NOTHING ca sa nu stricam modificarile facute de administrator
INSERT INTO public.document_types (code, label_ro, category, description, max_files, requirement, alternative_group, has_expiry, is_sensitive, sort_order) VALUES
  ('identity_card', 'Act de identitate (CI sau pașaport)', 'identitate', 'Față și verso, ca două fișiere sau într-un singur PDF.', 2, 'obligatoriu', NULL, TRUE, FALSE, 10),
  ('photo', 'Fotografie tip legitimație', 'identitate', 'Fotografie recentă, pe fundal deschis.', 1, 'optional', NULL, FALSE, FALSE, 20),
  ('birth_certificate', 'Certificat de naștere', 'identitate', '', 1, 'conditionat', NULL, FALSE, FALSE, 30),
  ('name_change_proof', 'Certificat de căsătorie / schimbare nume', 'identitate', 'Doar dacă numele diferă de cel din actele de studii.', 1, 'conditionat', NULL, FALSE, FALSE, 40),
  ('high_school_diploma', 'Diplomă de bacalaureat', 'studii', 'Sau echivalentul ei, dacă ai studiat în altă țară.', 2, 'obligatoriu', 'bac', FALSE, FALSE, 50),
  ('graduation_certificate', 'Adeverință de absolvire', 'studii', 'Dacă nu ai primit încă diploma, poți încărca adeverința; universitatea decide dacă o acceptă.', 1, 'conditionat', 'bac', FALSE, FALSE, 60),
  ('transcript', 'Foaie matricolă / supliment la diplomă', 'studii', '', 5, 'obligatoriu', NULL, FALSE, FALSE, 70),
  ('bachelor_diploma', 'Diplomă de licență + supliment', 'studii', 'Pentru admiterea la master.', 3, 'optional', NULL, FALSE, FALSE, 80),
  ('foreign_studies_recognition', 'Act de recunoaștere/echivalare a studiilor străine', 'studii', 'Pentru studiile finalizate în străinătate.', 2, 'conditionat', NULL, FALSE, FALSE, 90),
  ('language_certificate', 'Certificat de limbă străină', 'competente', '', 2, 'optional', NULL, TRUE, FALSE, 100),
  ('olympiad_diploma', 'Diplome de la olimpiade / concursuri', 'competente', '', 5, 'optional', NULL, FALSE, FALSE, 110),
  ('cv', 'CV', 'candidatura', '', 1, 'optional', NULL, FALSE, FALSE, 120),
  ('motivation_letter', 'Scrisoare de motivație', 'candidatura', '', 1, 'conditionat', NULL, FALSE, FALSE, 130),
  ('medical_certificate', 'Adeverință medicală', 'administrativ', '', 1, 'conditionat', NULL, TRUE, TRUE, 140),
  ('payment_proof', 'Dovada plății taxei de înscriere', 'administrativ', '', 1, 'conditionat', NULL, FALSE, FALSE, 150),
  ('special_status_proof', 'Documente pentru situații speciale', 'special', 'Documente care dovedesc apartenența la o categorie socială specială (opțional).', 3, 'optional', NULL, FALSE, TRUE, 160),
  ('other', 'Alte anexe relevante', 'altele', '', 5, 'optional', NULL, FALSE, FALSE, 170)
ON CONFLICT (code) DO NOTHING;

-- un rand = un document din biblioteca candidatului (ADMITERE-65 sect. 8.1)
-- statusurile din ADMITERE-87; „Lipsește” nu se salveaza, se calculeaza din ce nu a fost incarcat
CREATE TABLE IF NOT EXISTS public.documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  document_type_code VARCHAR(40) NOT NULL REFERENCES public.document_types(code),
  status VARCHAR(20) NOT NULL DEFAULT 'Încărcat' CHECK (status IN ('Încărcat', 'În verificare', 'Respins')),
  current_version_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_owner_type_idx ON public.documents (owner_id, document_type_code);

-- fiecare inlocuire face o versiune noua; cea veche ramane in istoric (ADMITERE-65 sect. 8.2)
CREATE TABLE IF NOT EXISTS public.document_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  version_no INTEGER NOT NULL CHECK (version_no >= 1),
  storage_path VARCHAR(64) NOT NULL UNIQUE,
  original_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(40) NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  sha256 CHAR(64) NOT NULL,
  uploaded_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (document_id, version_no)
);

DROP TRIGGER IF EXISTS documents_updated_at_trigger ON public.documents;
CREATE TRIGGER documents_updated_at_trigger BEFORE UPDATE ON public.documents
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
