import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Cont } from '../src/models/Cont.js';
import { ProfilCandidat } from '../src/models/ProfilCandidat.js';
import { Educatie } from '../src/models/Educatie.js';
const USER = '11111111-1111-4111-8111-111111111111';
const PROF = '22222222-2222-4222-8222-222222222222';

test('Cont nu expune hashul parolei', () => {
  const c = Cont.dinBazaDeDate({ id: USER, email: 'ana@exemplu.demo', role: 'candidate',
    email_verified: true, password_hash: 'secret' });
  assert.equal(c.emailVerified, true);
  assert.equal('password_hash' in c, false);
});
test('Profil personal partial permis', () => {
  const p = ProfilCandidat.dinFormular({ firstName: ' Ana ', userId: 'injectie', user_id: 'injectie' });
  assert.deepEqual(p.valideaza(), []);
  assert.equal(p.firstName, 'Ana');
  assert.equal(p.userId, undefined);
  assert.equal(p.catreBazaDeDate(USER).last_name, null);
});
test('ID-ul contului vine doar din sesiune', () => {
  const p = ProfilCandidat.dinFormular({ firstName: 'Ana', id: PROF, userId: PROF });
  assert.equal(p.id, undefined);
  assert.equal(p.catreBazaDeDate(USER).user_id, USER);
  assert.throws(() => p.catreBazaDeDate('nu-e-uuid'), /UUID/);
});
test('Profil: mapping SQL -> JS -> SQL', () => {
  const p = ProfilCandidat.dinBazaDeDate({ id: PROF, user_id: USER, first_name: 'Ana',
    last_name: 'Popescu', birth_date: new Date('2007-03-14T12:00:00Z'), phone: null, county: 'Iasi' });
  assert.equal(p.lastName, 'Popescu');
  assert.equal(p.catreBazaDeDate(USER).birth_date, '2007-03-14');
});
test('Profil: data inexistenta respinsa', () => {
  const p = ProfilCandidat.dinFormular({ birthDate: '2007-02-31' });
  assert.equal(p.valideaza().length, 1);
});
test('Profil: nume prea lung respins', () => {
  const p = ProfilCandidat.dinFormular({ lastName: 'X'.repeat(101) });
  assert.equal(p.valideaza().length, 1);
});
test('Educatie: formular partial si mapare', () => {
  const e = Educatie.dinFormular({ highSchool: ' Colegiul Exemplu ', graduationYear: '2026',
    bacAverage: '9.25', profile_id: USER });
  assert.deepEqual(e.valideaza(), []);
  assert.equal(e.profileId, undefined);
  assert.deepEqual(e.catreBazaDeDate(PROF), {
    profile_id: PROF, high_school: 'Colegiul Exemplu', graduation_year: 2026, bac_average: 9.25
  });
});
test('Educatie: medii si ani invalidi respinsi', () => {
  const e = Educatie.dinFormular({ bacAverage: '11', graduationYear: '2101' });
  assert.equal(e.valideaza().length, 2);
});
test('Educatie: goluri si zero nu devin date nenule din greseala', () => {
  const e = Educatie.dinFormular({ highSchool: '', bacAverage: '', graduationYear: '' });
  assert.deepEqual(e.valideaza(), []);
  assert.deepEqual(e.catreBazaDeDate(PROF), {
    profile_id: PROF, high_school: null, graduation_year: null, bac_average: null
  });
});
