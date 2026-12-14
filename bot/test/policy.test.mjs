import test from 'node:test';
import assert from 'node:assert/strict';
import { markerFor, dmPrompt, roomPrompt, limiter, fit } from '../policy.mjs';

const self = { key: 'BOTKEY', name: 'helper', domain: 'helper.ton' };
const M = markerFor('stories260K', 'b0a507e7ad0f');

test('marker', () => assert.equal(M, 'AI · stories260K · sha256 b0a507e7'));
test('dm: answers received, skips own, sent, and AI-marked', () => {
  assert.equal(dmPrompt({ direction: 'received', peer_key: 'U', text: ' hi  there ' }, self), 'hi there');
  assert.equal(dmPrompt({ direction: 'sent', peer_key: 'U', text: 'x' }, self), null);
  assert.equal(dmPrompt({ direction: 'received', peer_key: 'BOTKEY', text: 'x' }, self), null);
  assert.equal(dmPrompt({ direction: 'received', peer_key: 'U', text: `${M}\nOnce` }, self), null);
  assert.equal(dmPrompt({ direction: 'received', peer_key: 'U', text: 'AI · other-model · sha256 00\nx' }, self), null);
});
test('room: only when mentioned, mention stripped', () => {
  const ev = (text, key = 'U', kind = 'message') => ({ kind, text, actor: { key }, room: 'R' });
  assert.equal(roomPrompt(ev('hello all'), self), null);
  assert.equal(roomPrompt(ev('@helper tell a story'), self), 'tell a story');
  assert.equal(roomPrompt(ev('HELPER.TON: a cat'), self), ': a cat');
  assert.equal(roomPrompt(ev('@helper again', 'BOTKEY'), self), null);
  assert.equal(roomPrompt(ev('@helper', 'U', 'pin'), self), null);
  assert.equal(roomPrompt(ev(`${M}\n@helper`), self), null);
});
test('limiter: window', () => {
  let t = 0; const lim = limiter(1, 20000, () => t);
  assert.equal(lim('a'), true); assert.equal(lim('a'), false); assert.equal(lim('b'), true);
  t = 20001; assert.equal(lim('a'), true);
});
test('fit: 1400 bytes on a char boundary', () => {
  const s = fit('é'.repeat(1000));
  assert.equal(new TextEncoder().encode(s).length, 1400);
});
