const assert = require('node:assert/strict');
const { trimLength, mediaTime, mediaBase } = require('../src/app/local-editor-state.ts');

assert.equal(trimLength(0, 0.1, 1), 0.1);
assert.equal(trimLength(0.2, 0.3, 1), 0.1);
assert.equal(trimLength(1, 121, 121), 120);
for (const values of [
  [NaN,1,4],[-1,1,4],[1,1.01,4],[3,2,4],[1,5,4],
  [0,120.001,200],[0,Infinity,Infinity],[0,1,NaN],[0,0.0999,2],
]) assert.equal(trimLength(...values), null);
assert.equal(mediaTime(62.375), '01:02.375');
assert.equal(mediaTime(3670.02), '1:01:10.020');
assert.equal(mediaBase(2,5), '/api/v1/workspaces/2/channels/5/media');
console.log('PASS: timeline formatting, scope and real trim bounds');
