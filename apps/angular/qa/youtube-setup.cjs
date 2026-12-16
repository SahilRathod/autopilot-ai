const assert = require('node:assert/strict');
const fs = require('node:fs');
const t = fs.readFileSync('src/app/cloud-workspace.component.html','utf8').split("@case('youtube'){")[1].split('@default')[0];
assert.match(t, /cdkAccordionItem/);
assert.match(t, /\[attr\.aria-expanded\]/);
assert.match(t, /\[hidden\]/);
assert.match(t, /Connect YouTube on Windows/);
assert.doesNotMatch(t, /startConnect\(|accounts\.google\.com|127\.0\.0\.1/);
const local = fs.readFileSync('src/app/autopilot.component.html','utf8');
const yt = local.split("}@else if(view()==='youtube'){")[1].split("}@else if(view()==='studio'){")[0];
assert.match(yt, /\(click\)="startConnect\(\)"/);
assert.equal(local.match(/\(click\)="startConnect\(\)"/g).length,1);
console.log('PASS: Windows setup disclosure is keyboard-operable and cloud has no authentication or local API action.');

const controller = fs.readFileSync('src/app/autopilot.component.ts','utf8').split('  startConnect(){')[1].split('  removeLink(')[0];
assert.match(controller,/consentUrl\(task\.authorization_url,true\)/);
