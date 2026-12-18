// Tabel education (ADMITERE-63 sect. 7), separat de datele personale din profiles.
// Legatura e prin user_id, care vine doar din sesiunea verificata, nu din formular.
const isUuid = (v) => typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const textOrNull = (v) => typeof v === 'string' ? (v.replace(/[\s\0]+/g, ' ').trim() || null) : null;
const numericOrNull = (v) => v == null || v === '' ? null : Number(typeof v === 'string' ? v.replace(',', '.') : v);

// studiile de dupa liceu; un nivel fara nicio valoare este null
export const NIVELURI = ['colegiu', 'licenta', 'master'];
function nivel(n) {
  const r = { institutie: textOrNull(n?.institutie), an: numericOrNull(n?.an), medie: numericOrNull(n?.medie) };
  return Object.values(r).some((v) => v != null) ? r : null;
}

export class Educatie {
  constructor(data = {}) { Object.assign(this, data); }

  static dinFormular(form = {}) {
    return new Educatie({
      studyCountry: textOrNull(form.studyCountry),
      highSchool: textOrNull(form.highSchool),
      graduationYear: numericOrNull(form.graduationYear),
      track: textOrNull(form.track),
      bacStatus: textOrNull(form.bacStatus),
      bacAverage: numericOrNull(form.bacAverage),
      studiedAbroad: form.studiedAbroad === true,
      niveluri: Object.fromEntries(NIVELURI.map((n) => [n, nivel(form.niveluri?.[n])]))
    });
  }
  static dinBazaDeDate(row) {
    return new Educatie({
      userId: row.user_id, studyCountry: row.study_country, highSchool: row.high_school,
      graduationYear: row.graduation_year, track: row.track, bacStatus: row.bac_status,
      bacAverage: row.bac_average == null ? null : Number(row.bac_average),
      studiedAbroad: row.studied_abroad,
      niveluri: { colegiu: null, licenta: null, master: null, ...row.levels }
    });
  }
  valideaza() {
    const errors = [];
    for (const [field, max] of [['highSchool', 150], ['track', 100], ['bacStatus', 30]]) {
      const value = this[field];
      if (value != null && (typeof value !== 'string' || value.length > max)) {
        errors.push(`${field}: text invalid sau prea lung (maximum ${max}).`);
      }
    }
    if (this.studyCountry != null && !/^[A-Z]{2}$/.test(this.studyCountry)) {
      errors.push('studyCountry: cod de tara din 2 litere.');
    }
    if (this.graduationYear != null && (!Number.isInteger(this.graduationYear) ||
        this.graduationYear < 1990 || this.graduationYear > new Date().getFullYear() + 1)) {
      errors.push('graduationYear: de la 1990 pana la anul curent + 1.');
    }
    if (this.bacAverage != null && (typeof this.bacAverage !== 'number' ||
        !Number.isFinite(this.bacAverage) || this.bacAverage < 6 || this.bacAverage > 10 ||
        Math.abs(this.bacAverage * 100 - Math.round(this.bacAverage * 100)) > 1e-8)) {
      errors.push('bacAverage: in afara intervalului 6..10 sau > 2 zecimale.');
    }
    return errors;
  }
  catreBazaDeDate(userIdDinSesiuneVerificata) {
    if (!isUuid(userIdDinSesiuneVerificata)) throw new Error('UUID invalid din sesiunea verificata.');
    return {
      user_id: userIdDinSesiuneVerificata,
      study_country: this.studyCountry ?? null,
      high_school: this.highSchool ?? null,
      graduation_year: this.graduationYear ?? null,
      track: this.track ?? null,
      bac_status: this.bacStatus ?? null,
      bac_average: this.bacAverage ?? null,
      studied_abroad: this.studiedAbroad ?? false,
      levels: this.niveluri ?? null
    };
  }
}
