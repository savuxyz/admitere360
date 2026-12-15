import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const sql = readFileSync(new URL('../sql/001_initial_schema.sql', import.meta.url), 'utf8');
test('schema PostgreSQL contine cele patru tabele', () => {
  for (const table of ['users', 'profiles', 'education', 'sessions']) {
    assert.match(sql, new RegExp('CREATE TABLE IF NOT EXISTS public\\.' + table + '\\b'));
  }
});
test('profilele sunt legate unic de conturi', () => {
  assert.match(sql, /user_id UUID NOT NULL UNIQUE REFERENCES public\.users\(id\)/);
});
test('educatia este separata de profil', () => {
  assert.match(sql, /user_id UUID PRIMARY KEY REFERENCES public\.users\(id\)/);
});
test('datele profilului sunt optionale', () => {
  assert.match(sql, /last_name VARCHAR\(50\),/);
  assert.match(sql, /birth_date DATE,/);
});
const docs = readFileSync(new URL('../sql/002_documents.sql', import.meta.url), 'utf8');
test('ADMITERE-87: schema documentelor are catalogul, documentele si versiunile', () => {
  for (const table of ['document_types', 'documents', 'document_versions']) {
    assert.match(docs, new RegExp('CREATE TABLE IF NOT EXISTS public\\.' + table + '\\b'));
  }
  assert.equal((docs.match(/^  \('[a-z_]+', /gm) || []).length, 17);
});
