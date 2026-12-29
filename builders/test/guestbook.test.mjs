// Run with: npm test     (after: npm run build)
import assert from 'node:assert/strict';
import test from 'node:test';
import { Lab } from '../lab.mjs';

const lines = b => { const out = []; for (let at = 0; at < b.length;) { const n = b.readInt32LE(at), x = b.subarray(at + 4, at + 4 + n); out.push({ block: x.readInt32LE(32), text: x.subarray(36).toString() }); at += 4 + n; } return out; };

test('people sign the guest book, and it keeps the last twenty', () => {
  const lab = new Lab(), [ann, bob] = lab.people, app = lab.publish(ann, 'guestbook');
  lab.call(ann, app, { data: 'Hello from Ann', pay: 0.1 }); lab.call(bob, app, { data: 'gm 🐶', pay: 0.1 });
  assert.deepEqual(Lab.failed(lab.block()), []);
  assert.deepEqual(lines(lab.view(app)).map(l => l.text), ['gm 🐶', 'Hello from Ann']);
  assert.ok(Math.abs(lab.balance(bob) - 499.89) < 1e-9, 'a line and the ordinary fee, and nothing else');
  // Paying too little, or writing nothing: undone, and only the fee is gone.
  lab.call(bob, app, { data: 'cheap', pay: 0.05 }); lab.call(ann, app, { pay: 0.1 });
  assert.deepEqual(Lab.failed(lab.block()), ['a line costs 0.1 FRONK', 'write 1 to 100 bytes']);
  assert.ok(Math.abs(lab.balance(bob) - 499.88) < 1e-9);
  for (let i = 0; i < 30; i++) { lab.call(bob, app, { data: `line ${i}`, pay: 0.1 }); lab.block(); }
  const now = lines(lab.view(app)); assert.equal(now.length, 20); assert.equal(now[0].text, 'line 29'); assert.ok(lab.app(app).balance < 1);
});
