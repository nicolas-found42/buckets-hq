import assert from 'node:assert/strict';
import { test } from 'node:test';
import { playerIndex } from '../dashboard/player-picker.js';

const aliases = { 'pistol pete': 'Pete Maravich', 't-mac': 'Tracy McGrady' };

test('player suggestions preserve IDs, rank full matches and normalize aliases and accents', () => {
  const find = playerIndex({ aliases, players: [
    [77459, 'Pete Maravich', 1970], [77458, 'Peter Maravich', 1946],
    [1503, 'Tracy McGrady', 1997], [203999, 'Nikola Jokic', 2015],
    [1, 'Other Pete', 1980], [2, 'Pete', 2000],
  ] });
  assert.deepEqual(find('marav').map(p => p.id), [77459, 77458]);
  assert.equal(find('pistol p')[0].id, 77459);
  assert.equal(find('tmac')[0].id, 1503);
  assert.equal(find('JOKIĆ')[0].id, 203999);
  assert.equal(find('Pete')[0].id, 2);
  assert.deepEqual(find('missing'), []);
  assert.equal(find('').length, 6);
});

test('same name and debut season require another identifier', () => {
  const find = playerIndex({ aliases, players: [
    [203183, 'Tony Mitchell', 2013], [203502, 'Tony Mitchell', 2013],
  ] });
  assert.deepEqual(find('Tony Mitchell').map(p => [p.id, p.duplicate]), [[203183,true], [203502,true]]);
});

test('without a warehouse a nickname can still be selected for a name lookup', () => {
  const [pete] = playerIndex({ players: null, aliases })('Pistol');
  assert.equal(pete.name, 'Pete Maravich');
  assert.equal(pete.id, null);
});
