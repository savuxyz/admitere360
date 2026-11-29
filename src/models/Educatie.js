// Tabel education, separat de datele personale din profiles.
const isUuid = (v) => typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export class Educatie {
  constructor(data = {}) { Object.assign(this, data); }

  static dinFormular(form = {}) {
    const highSchool = typeof form.highSchool === 'string' ? form.highSchool.trim() : null;
    const numericOrNull = (v) => v == null || v === '' ? null : Number(v);
    return new Educatie({
      highSchool: highSchool || null,
      graduationYear: numericOrNull(form.graduationYear),
      bacAverage: numericOrNull(form.bacAverage)
    });
  }
  static dinBazaDeDate(row) {
    return new Educatie({
      profileId: row.profile_id, highSchool: row.high_school,
      graduationYear: row.graduation_year,
      bacAverage: row.bac_average == null ? null : Number(row.bac_average)
    });
  }
  valideaza() {
    const errors = [];
    if (this.highSchool != null && (typeof this.highSchool !== 'string' ||
        !this.highSchool.trim() || this.highSchool.length > 150)) {
      errors.push('highSchool: text invalid sau prea lung.');
    }
    if (this.graduationYear != null && (!Number.isInteger(this.graduationYear) ||
        this.graduationYear < 1950 || this.graduationYear > 2100)) {
      errors.push('graduationYear: in afara intervalului 1950..2100.');
    }
    if (this.bacAverage != null && (typeof this.bacAverage !== 'number' ||
        !Number.isFinite(this.bacAverage) || this.bacAverage < 6 || this.bacAverage > 10 ||
        Math.abs(this.bacAverage * 100 - Math.round(this.bacAverage * 100)) > 1e-8)) {
      errors.push('bacAverage: in afara intervalului 6..10 sau > 2 zecimale.');
    }
    return errors;
  }
  catreBazaDeDate(profileIdFromDb) {
    if (!isUuid(profileIdFromDb)) throw new Error('UUID invalid pentru profil.');
    return {
      profile_id: profileIdFromDb,
      high_school: this.highSchool ?? null,
      graduation_year: this.graduationYear ?? null,
      bac_average: this.bacAverage ?? null
    };
  }
}
