const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const component = name => fs.readFileSync(path.join(__dirname,'..','src','app',name),'utf8');
const config = require('../package.json');
const template = component('autopilot.component.html');
const controller = component('autopilot.component.ts');

assert.equal(config.dependencies['@angular/material'], require('@angular/cdk/package.json').version);
assert.match(controller,/imports:\[[^\]]*MatButtonModule[^\]]*MatProgressBarModule/);
assert.match(template,/<button matButton="filled" type="submit"[^>]*>[^<]*Search YouTube/);
assert.match(template,/<button matButton="filled" type="button"[^>]*>[^<]*Load 28-day report/);
assert.match(template,/<mat-progress-bar[^>]*aria-label="Searching YouTube references"/);
assert.match(template,/<mat-progress-bar[^>]*aria-label="Loading channel report"/);
for (const metric of ['Subscribers','Channel views','Public videos']) {
  assert.match(template,new RegExp('<svg[^>]*>[\\s\\S]*?</svg></span><div><small>'+metric+'</small>'));
}
console.log('PASS: scoped Angular Material controls, labeled loading progress and SVG metric icons.');
