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
const dashboard = component('operations-dashboard.component.html');
const metrics = component('operations-dashboard.component.ts');
const icons = component('operations-icon.component.ts');
assert.match(dashboard,/<app-operations-icon \[name\]="item.icon"/);
assert.match(icons,/<svg[^>]* viewBox="0 0 24 24"/);
for (const [label,icon] of [['Subscribers','channels'],['Lifetime views','views'],['Public videos','youtube']]) {
  assert.ok(metrics.includes(`{label:'${label}', icon:'${icon}'`));
}
console.log('PASS: scoped Angular Material controls, labeled loading progress and SVG metric icons.');
