const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
(async()=>{
  await import('@angular/compiler');
  const fixtureFile=path.join(__dirname,'.youtube-contract-'+process.pid+'.mjs');
  const raw=fs.readFileSync(path.join(__dirname,'../src/app/youtube-api.ts'),'utf8');
  const content=ts.transpileModule(raw,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,experimentalDecorators:true}}).outputText;
  fs.writeFileSync(fixtureFile,content,{flag:'wx'});
  try {
    const {client,consentUrl,metric}=await import(require('node:url').pathToFileURL(fixtureFile));
    const calls=[];
    const api=client(async (url,args)=>{
      calls.push([url,args.method,args.body,args.cache]);
      return new Response(JSON.stringify({fixture:true}));
    });
    await api.workspaces();await api.channels(7);await api.status(7,9);await api.snapshot(7,9);await api.connect(7,9);await api.authorizeAnalytics(7,9);await api.report(7,9);await api.discover(7,9," Forza & rivals ",30);
    assert.deepEqual(calls.map(c=>c.slice(0,2)),[
      ['/api/v1/workspaces','GET'],['/api/v1/workspaces/7/channels','GET'],
      ['/api/v1/workspaces/7/channels/9/youtube','GET'],['/api/v1/workspaces/7/channels/9/youtube/insights','GET'],
      ['/api/v1/workspaces/7/channels/9/youtube/connect','POST'],
      ['/api/v1/workspaces/7/channels/9/youtube/authorize-analytics','POST'],
      ['/api/v1/workspaces/7/channels/9/youtube/insights/report','GET'],
      ['/api/v1/workspaces/7/channels/9/youtube/insights/discover?q=Forza+%26+rivals&days=30','GET']]);
    assert.ok(calls.every(c=>c[3]==='no-store'));
    assert.equal(calls[4][2],'{}');
    const u=new URL('https://accounts.google.com/o/oauth2/v2/auth');
    u.searchParams.set('scope','https://www.googleapis.com/auth/youtube.readonly');
    assert.equal(consentUrl(u.href),u.href);
    assert.throws(()=>consentUrl(u.href.replace('accounts.google.com','wrong.example')));
    u.searchParams.append('something','fixture');
    u.searchParams.set('scope','https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload');
    assert.throws(()=>consentUrl(u.href));
    const read='https://www.googleapis.com/auth/youtube.readonly', analytics='https://www.googleapis.com/auth/yt-analytics.readonly';
    u.searchParams.set('scope',analytics+' '+read);
    assert.equal(consentUrl(u.href,true),u.href);
    assert.throws(()=>consentUrl(u.href));
    u.searchParams.set('scope',read+' https://www.googleapis.com/auth/youtube.upload');
    assert.throws(()=>consentUrl(u.href,true));
    u.searchParams.set('scope',analytics+' '+read);
    u.searchParams.append('scope',read);
    assert.throws(()=>consentUrl(u.href,true));
    assert.equal(metric(null),'—');assert.equal(metric('0'),'0');assert.equal(metric('123456'),'1,23,456');
    assert.equal(metric('9007199254740993'),'9,00,71,99,25,47,40,993');
    assert.equal(metric(12.5),'12.5');
    const failing=client(async()=>new Response(JSON.stringify({detail:'Google request failed'}),{status:503}));
    await assert.rejects(()=>failing.snapshot(7,9),/Google request failed/);
    const offline=client(async()=>{throw Error('offline');});
    await assert.rejects(()=>offline.workspaces(),/did not respond/);
    console.log('PASS: profile-scoped API calls, no-store, read-only Google consent validation, missing vs zero values, upstream/offline errors.');
  }finally{fs.unlinkSync(fixtureFile);}
})().catch(e=>{console.error(e);process.exitCode=1;});
