import { cpSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
const origin='dist/ng-tailadmin/browser', target='dist/cloud-preview';
rmSync(target,{recursive:true,force:true});
cpSync(origin,target,{recursive:true});
const index=target+'/index.html';
const source=readFileSync(index,'utf8');
if(!source.includes('<base href="/angular/">'))throw new Error('Unexpected Angular base');
writeFileSync(index,source.replace('<base href="/angular/">','<base href="/"><meta name="autopilot-mode" content="cloud-demo">'));
