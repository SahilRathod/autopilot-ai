const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

(async () => {
  // The workflow module is standalone; transpile it without starting Angular.
  const source = fs.readFileSync(path.join(__dirname, '../src/app/demo-workflow.ts'), 'utf8');
  const code = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.ESNext}}).outputText;
  const {rightsPreflight, schedulePreflight} = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
  const empty = {basis: '', source: '', evidence: '', attribution: ''};
  const owned = {...empty, basis: 'owned', source: 'My local recording'};
  const licensed = {...empty, basis: 'licensed', source: 'Audio Library', evidence: 'Download receipt and license terms', attribution: 'Artist name'};
  const silent = {...empty, basis: 'none'};
  const draft = {title: 'Replay breakdown', footage: owned, audio: licensed, scheduleAt: '2030-01-02T12:00:00+05:30'};
  const now = Date.parse('2030-01-01T00:00:00Z');

  assert.deepEqual(rightsPreflight(draft), {ready: true, errors: []});
  assert.equal(rightsPreflight({...draft, title: '   '}).ready, false);
  assert.match(rightsPreflight({...draft, footage: {...owned, source: '  '}}).errors.join(), /Footage.*source/);
  assert.match(rightsPreflight({...draft, audio: {...licensed, evidence: '  '}}).errors.join(), /Audio.*license/);
  assert.match(rightsPreflight({...draft, footage: silent}).errors.join(), /Footage/);
  assert.match(rightsPreflight({...draft, footage: {...owned, basis: 'reference-only'}}).errors.join(), /Footage.*reference/);
  assert.match(rightsPreflight({...draft, audio: {...licensed, basis: 'reference-only'}}).errors.join(), /Audio.*reference/);
  assert.match(rightsPreflight({...draft, audio: {...empty,basis: 'unsupported'}}).errors.join(), /Audio/);
  assert.equal(rightsPreflight({...draft, audio: silent}).ready, true);
  assert.equal(rightsPreflight({...draft, audio: {...silent, source: 'A track is listed'}}).ready, false);
  assert.equal(rightsPreflight({...draft, footage: {...owned, basis: 'generated'}}).ready, true);
  assert.equal(rightsPreflight({...draft, footage: {...owned, basis: 'generated', source: ''}}).ready, false);

  assert.deepEqual(schedulePreflight(draft, now), {ready: true, errors: [], scheduleIso: '2030-01-02T06:30:00.000Z'});
  assert.deepEqual(schedulePreflight({...draft, scheduleAt:'2030-01-02T12:00'}, now), {
    ready: true, errors: [], scheduleIso: new Date(2030,0,2,12).toISOString(),
  });
  assert.equal(schedulePreflight({...draft, scheduleAt:'2032-02-29T12:00Z'}, now).ready, true);
  for (const scheduleAt of ['', 'tomorrow', '2030-02-29T12:00', '2030-02-31T12:00Z', '2030-01-02T24:00Z', '2030-01-02T12:00+15:00', '2030-01-02T12:00+14:01', '2030-01-02T12:00+05:60', '2029-12-31T23:59Z', '2030-01-01T00:00:00Z']) {
    assert.equal(schedulePreflight({...draft, scheduleAt}, now).ready, false, scheduleAt);
    assert.equal(schedulePreflight({...draft, scheduleAt}, now).scheduleIso, null, scheduleAt);
  }
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (timezone === 'America/New_York') {
    // The clock jumps from 01:59 to 03:00 on this day.
    assert.equal(schedulePreflight({...draft, scheduleAt:'2030-03-10T02:30'}, now).ready, false);
  }
  if (timezone === 'Pacific/Apia') {
    // The local calendar skipped 30 December 2011 altogether.
    assert.equal(schedulePreflight({...draft, scheduleAt:'2011-12-30T12:00'}, 0).ready, false);
  }

  const gated = schedulePreflight({...draft, footage: empty}, now);
  assert.equal(gated.ready, false);
  assert.equal(gated.scheduleIso, null);
  assert.equal(schedulePreflight(draft, NaN).ready, false);
  console.log('PASS: footage rights, silent drafts, reference-only gating, license evidence, UTC conversion, invalid/past date rejection, and rights-blocked scheduling.');
})().catch(error => { console.error(error); process.exitCode = 1; });
