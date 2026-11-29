// Profil personal: users 1 - 0..1 profiles. Toate campurile personale pot lipsi.
// Formularele NU au voie sa furnizeze id/user_id din sesiune.
const FIELDS = ['lastName', 'firstName', 'birthDate', 'phone', 'county'];
const COLUMN = { lastName: 'last_name', firstName: 'first_name', birthDate: 'birth_date', phone: 'phone', county: 'county' };
const isUuid = (v) => typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

function dateIso(d) {
  if (!(d instanceof Date)) return d ?? null;
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function validDate(v) {
  if (v == null) return true;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v &&
    v <= new Date().toISOString().slice(0, 10);
}

export class ProfilCandidat {
  constructor(data = {}) { Object.assign(this, data); }

  static dinFormular(form = {}) {
    const data = {};
    for (const key of FIELDS) {
      if (!Object.hasOwn(form, key)) continue;
      const val = form[key];
      data[key] = typeof val === 'string' ? (val.trim() || null) : (val ?? null);
    }
    return new ProfilCandidat(data);
  }

  static dinBazaDeDate(row) {
    return new ProfilCandidat({
      id: row.id, userId: row.user_id,
      lastName: row.last_name, firstName: row.first_name,
      birthDate: dateIso(row.birth_date), phone: row.phone, county: row.county,
      createdAt: row.created_at, updatedAt: row.updated_at
    });
  }

  valideaza() {
    const errors = [];
    for (const [field, max] of [['lastName',100],['firstName',100],['phone',20],['county',50]]) {
      const value = this[field];
      if (value != null && (typeof value !== 'string' || !value.trim() || value.length > max)) {
        errors.push(`${field}: text invalid sau prea lung (maximum ${max}).`);
      }
    }
    if (!validDate(this.birthDate)) errors.push('birthDate: data invalida sau viitoare.');
    return errors;
  }

  catreBazaDeDate(userIdDinSesiuneVerificata) {
    if (!isUuid(userIdDinSesiuneVerificata)) throw new Error('UUID invalid din sesiunea verificata.');
    const data = { user_id: userIdDinSesiuneVerificata };
    for (const f of FIELDS) data[COLUMN[f]] = this[f] ?? null;
    return data;
  }
}
