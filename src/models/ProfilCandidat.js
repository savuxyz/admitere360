// Profil personal: users 1 - 0..1 profiles. Toate campurile personale pot lipsi.
// Formularele NU au voie sa furnizeze id/user_id din sesiune.
// current_step si is_complete le seteaza serverul, nu vin din formular.
const COLUMN = {
  lastName: 'last_name', firstName: 'first_name', birthDate: 'birth_date', citizenship: 'citizenship',
  phone: 'phone', addressLocality: 'address_locality', addressStreet: 'address_street', addressCounty: 'address_county',
  cnp: 'cnp', idSeries: 'id_series', idIssuer: 'id_issuer', idExpiry: 'id_expiry'
};
export const FIELDS = Object.keys(COLUMN);
const isUuid = (v) => typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

function dateIso(d) {
  if (!(d instanceof Date)) return d ?? null;
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
// zi care exista in calendar, scrisa aaaa-ll-zz
export function dataCorecta(v) {
  if (typeof v !== 'string' || !/^(19|2\d)\d{2}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export class ProfilCandidat {
  constructor(data = {}) { Object.assign(this, data); }

  static dinFormular(form = {}) {
    const data = {};
    for (const key of FIELDS) {
      if (!Object.hasOwn(form, key)) continue;
      const val = form[key];
      data[key] = typeof val === 'string' ? (val.replace(/[\s\0]+/g, ' ').trim() || null) : (val ?? null);
    }
    return new ProfilCandidat(data);
  }

  static dinBazaDeDate(row) {
    return new ProfilCandidat({
      id: row.id, userId: row.user_id,
      lastName: row.last_name, firstName: row.first_name,
      birthDate: dateIso(row.birth_date), citizenship: row.citizenship, phone: row.phone,
      addressLocality: row.address_locality, addressStreet: row.address_street, addressCounty: row.address_county,
      cnp: row.cnp, idSeries: row.id_series, idIssuer: row.id_issuer, idExpiry: dateIso(row.id_expiry),
      currentStep: row.current_step, isComplete: row.is_complete,
      createdAt: row.created_at, updatedAt: row.updated_at
    });
  }

  valideaza() {
    const errors = [];
    for (const [field, max] of [['lastName',50],['firstName',50],['phone',20],['addressLocality',100],['addressStreet',150],
      ['addressCounty',50],['cnp',13],['idSeries',20],['idIssuer',100]]) {
      const value = this[field];
      if (value != null && (typeof value !== 'string' || !value.trim() || value.length > max)) {
        errors.push(`${field}: text invalid sau prea lung (maximum ${max}).`);
      }
    }
    if (this.birthDate != null && (!dataCorecta(this.birthDate) || this.birthDate > new Date().toISOString().slice(0, 10))) errors.push('birthDate: data invalida sau viitoare.');
    if (this.idExpiry != null && !dataCorecta(this.idExpiry)) errors.push('idExpiry: data invalida.');
    if (this.citizenship != null && !/^[A-Z]{2}$/.test(this.citizenship)) errors.push('citizenship: cod de tara din 2 litere.');
    return errors;
  }

  catreBazaDeDate(userIdDinSesiuneVerificata) {
    if (!isUuid(userIdDinSesiuneVerificata)) throw new Error('UUID invalid din sesiunea verificata.');
    const data = { user_id: userIdDinSesiuneVerificata };
    for (const f of FIELDS) data[COLUMN[f]] = this[f] ?? null;
    return data;
  }
}
