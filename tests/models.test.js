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
    last_name: 'Popescu', birth_date: new Date('2007-03-14T12:00:00Z'), citizenship: 'RO', phone: null,
    address_locality: 'Iasi', address_street: 'Str. Exemplu 1', current_step: 2, is_complete: false });
  assert.equal(p.lastName, 'Popescu');
  assert.equal(p.currentStep, 2);
  const row = p.catreBazaDeDate(USER);
  assert.equal(row.birth_date, '2007-03-14');
  assert.equal(row.address_locality, 'Iasi');
  assert.equal('current_step' in row, false);
});
test('Profil: pasul si starea de completare nu vin din formular', () => {
  const p = ProfilCandidat.dinFormular({ firstName: 'Ana', currentStep: 3, isComplete: true });
  assert.equal(p.currentStep, undefined);
  assert.equal(p.isComplete, undefined);
});
test('Profil: data inexistenta respinsa', () => {
  const p = ProfilCandidat.dinFormular({ birthDate: '2007-02-31' });
  assert.equal(p.valideaza().length, 1);
});
test('Profil: nume prea lung si cetatenie gresita respinse', () => {
  const p = ProfilCandidat.dinFormular({ lastName: 'X'.repeat(51), citizenship: 'Romania' });
  assert.equal(p.valideaza().length, 2);
});
test('Educatie: formular partial si mapare', () => {
  const e = Educatie.dinFormular({ studyCountry: 'RO', highSchool: ' Colegiul Exemplu ', graduationYear: '2026',
    track: 'Matematica-informatica', bacStatus: 'Promovat', bacAverage: '9.25', user_id: PROF });
  assert.deepEqual(e.valideaza(), []);
  assert.equal(e.userId, undefined);
  assert.deepEqual(e.catreBazaDeDate(USER), {
    user_id: USER, study_country: 'RO', high_school: 'Colegiul Exemplu', graduation_year: 2026,
    track: 'Matematica-informatica', bac_status: 'Promovat', bac_average: 9.25, studied_abroad: false,
    levels: { colegiu: null, licenta: null, master: null }
  });
});
test('Educatie: medii si ani invalidi respinsi', () => {
  const e = Educatie.dinFormular({ bacAverage: '11', graduationYear: '1989' });
  assert.equal(e.valideaza().length, 2);
});
test('Educatie: goluri si zero nu devin date nenule din greseala', () => {
  const e = Educatie.dinFormular({ highSchool: '', bacAverage: '', graduationYear: '' });
  assert.deepEqual(e.valideaza(), []);
  assert.deepEqual(e.catreBazaDeDate(USER), {
    user_id: USER, study_country: null, high_school: null, graduation_year: null,
    track: null, bac_status: null, bac_average: null, studied_abroad: false,
    levels: { colegiu: null, licenta: null, master: null }
  });
});
