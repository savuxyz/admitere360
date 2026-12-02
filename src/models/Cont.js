// Datele publice ale contului; NU expune password_hash sau tokenuri.
export class Cont {
  constructor({ id, email, role = 'candidate', emailVerified = false, createdAt = null } = {}) {
    this.id = id;
    this.email = email;
    this.role = role;
    this.emailVerified = emailVerified;
    this.createdAt = createdAt;
  }
  static dinBazaDeDate(row) {
    return new Cont({
      id: row.id,
      email: row.email,
      role: row.role,
      emailVerified: row.email_verified,
      createdAt: row.created_at
    });
  }
}
