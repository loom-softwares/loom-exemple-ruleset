import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dueGrants } from '../lib/progression.mjs';

const TABLE = [
  { level: 1, grants: [{ name: 'Second Wind', type: 'ability' }] },
  { level: 2, grants: [{ name: 'Fireball', itemId: 'item-9', type: 'spell' }] },
  { level: 5, grants: [{ name: 'Extra Attack', type: 'ability' }] },
  { level: 20, grants: [{ name: 'Capstone', type: 'ability' }] },
];

test('lists the grants of every row up to the level, in table order', () => {
  assert.deepEqual(dueGrants(TABLE, 2, []), [
    { name: 'Second Wind', itemId: '', type: 'ability' },
    { name: 'Fireball', itemId: 'item-9', type: 'spell' },
  ]);
});

test('a level below the first row grants nothing', () => {
  assert.deepEqual(dueGrants(TABLE, 0, []), []);
});

test('rows above the level are not granted', () => {
  const names = dueGrants(TABLE, 4, []).map((g) => g.name);
  assert.deepEqual(names, ['Second Wind', 'Fireball']);
});

test('owned names are skipped, compared without case', () => {
  const names = dueGrants(TABLE, 5, ['second wind', 'FIREBALL']).map((g) => g.name);
  assert.deepEqual(names, ['Extra Attack']);
});

test('a name granted by two rows is granted once', () => {
  const table = [
    { level: 1, grants: [{ name: 'Shield' }] },
    { level: 3, grants: [{ name: 'shield' }, { name: 'Bash' }] },
  ];
  assert.deepEqual(dueGrants(table, 3, []).map((g) => g.name), ['Shield', 'Bash']);
});

test('at max level every row is due, and an unknown type falls back to empty', () => {
  const due = dueGrants(TABLE, 20, []);
  assert.equal(due.length, 4);
  assert.equal(due[3].name, 'Capstone');
  assert.equal(dueGrants([{ level: 1, grants: [{ name: 'Plain' }] }], 1, [])[0].type, '');
});

test('bad entries are ignored: no table, rows without grants, grants without a name', () => {
  assert.deepEqual(dueGrants(undefined, 5, []), []);
  assert.deepEqual(dueGrants(null, 5, []), []);
  assert.deepEqual(dueGrants([null, { level: 1 }, { level: 1, grants: [{ type: 'ability' }, null, { name: '' }] }], 5, []), []);
  assert.deepEqual(dueGrants([{ level: 1, grants: 'nope' }], 5, []), []);
});
