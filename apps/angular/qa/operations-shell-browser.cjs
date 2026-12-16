const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs=require('node:fs');
const path=require('node:path');
// Run with Playwright installed outside the app and a compiled Angular browser folder.
const files=path.resolve(process.argv[2] || 'dist/ng-tailadmin/browser');
const screenshots=process.env.OPERATIONS_SCREENSHOTS;
const profile='A thoroughly long profile for Nightmare Gaming captures';
const fixture={id:'UC_fixture',title:'Nightmare Gaming example',subscriber_count:'14',video_count:'11',view_count:'5000'};
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
 try{
  const p=await b.newPage({viewport:{width:320,height:850},reducedMotion:'reduce'});
  const errors=[];
  let failedSync=false;
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',async r=>{
    const u=new URL(r.request().url()), k=u.pathname;
    if(u.hostname==='fonts.googleapis.com')return r.fulfill({contentType:'text/css',body:''});
    if(u.host!=='fixture.test')return r.abort();
    if(k.startsWith('/api/')) {
      if(k.endsWith('/workspaces'))return r.fulfill({json:[{id:1,name:'Deliberately long creator workspace for footage'}]});
      if(k.endsWith('/channels'))return r.fulfill({json:[{id:1,name:profile},{id:2,name:'Disconnected channel'}]});
      if(k.endsWith('/media/assets') || k.endsWith('/media/render-tasks') || k.endsWith('/scheduler/eligible-exports') || k.endsWith('/scheduler/plans'))return r.fulfill({json:[]});
      if(k.endsWith('/insights') && failedSync)return r.fulfill({status:503,json:{detail:'Fixture sync unavailable'}});
      if(k.endsWith('/insights'))return r.fulfill({json:{fetched_at:'2026-12-16T18:30:00Z',channel:{id:fixture.id,title:fixture.title,subscribers:14,views:5000,public_videos:null},videos:[],more_uploads:false}});
      return r.fulfill({json:{configured:true,windows_supported:true,connected:k.endsWith('/1/youtube'),analytics_authorized:true,upload_authorized:false,manage_authorized:false,channel:k.endsWith('/1/youtube')?fixture:null}});
    }
    const rel=k.replace(/^\/angular\//,'');
    const f=path.join(files,rel?.includes('.')?rel:'index.html');
    return fs.existsSync(f)?r.fulfill({path:f}):r.fulfill({status:404});
  });
  await p.goto('http://fixture.test/angular/dashboard');
  await p.getByRole('heading',{name:'Creator workspace',exact:true}).waitFor({timeout:2500});
  await p.getByText('YouTube read only',{exact:true}).waitFor();
  await p.waitForFunction(()=>getComputedStyle(document.querySelector('.studio-skip')).position==='fixed',null,{timeout:2500});
  let toggle=p.getByRole('button',{name:'Open navigation'});
  await toggle.focus();await p.keyboard.press('Enter');
  const menu=p.getByRole('navigation',{name:'Main navigation'});
  await menu.waitFor();
  const inside=()=>p.evaluate(()=>!!document.activeElement.closest('#autopilot-navigation'));
  await p.waitForFunction(()=>!!document.activeElement?.closest('#autopilot-navigation'),null,{timeout:2500});
  for(let i=0;i<9;i++){await p.keyboard.press('Tab');assert.equal(await inside(),true);}
  await p.keyboard.press('Escape');
  await toggle.waitFor();
  await p.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Open navigation', null, {timeout:2500});
  const switcher=p.getByRole('button',{name:/Change workspace and channel/});
  assert.ok((await switcher.getAttribute('aria-label')).includes(profile));
  await switcher.click();
  const dialog=p.getByRole('dialog',{name:/Change workspace and channel/});
  await dialog.waitFor();
  await dialog.getByRole('combobox',{name:'Channel profile'}).selectOption({label:'Disconnected channel'});
  await p.keyboard.press('Escape');
  await switcher.waitFor();
  await p.waitForFunction(()=>document.activeElement?.getAttribute('aria-haspopup')==='dialog',null,{timeout:2500});
  await p.getByText('Not linked',{exact:true}).first().waitFor();
  assert.equal(await p.getByRole('link',{name:'Connect YouTube',exact:true}).count(),1);
  assert.equal(await p.getByRole('heading',{name:'Channel totals'}).count(),0);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),320);
  assert.equal(await p.locator('mat-sidenav-content').evaluate(el=>el.scrollWidth),320);
  await switcher.click();
  await dialog.getByRole('combobox',{name:'Channel profile'}).selectOption({label:profile});
  await dialog.getByRole('button',{name:'Done'}).click();
  await p.getByRole('button',{name:'Sync channel'}).click();
  await p.getByText('5,000',{exact:true}).waitFor();
  assert.ok(await p.getByText('Not provided',{exact:true}).isVisible());
  if(screenshots){
    await p.setViewportSize({width:390,height:844});
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),390);
    assert.equal(await p.locator('mat-sidenav-content').evaluate(el=>el.scrollWidth),390);
    await p.screenshot({path:path.join(screenshots,'operations-mobile.png'),fullPage:true});
  }
  failedSync=true;
  await p.getByRole('button',{name:'Sync channel'}).click();
  await p.getByRole('alert').getByText('Fixture sync unavailable',{exact:true}).waitFor();
  assert.ok(await p.getByText('5,000',{exact:true}).isVisible());
  failedSync=false;
  await p.setViewportSize({width:1440,height:900});
  await menu.waitFor();
  assert.equal(await toggle.count(),0);
  assert.equal(await p.getByRole('link',{name:'Dashboard',exact:true}).getAttribute('aria-current'),'page');
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),1440);
  await p.getByRole('button',{name:'Sync channel'}).click();
  await p.getByRole('alert').waitFor({state:'hidden'});
  if(screenshots)await p.screenshot({path:path.join(screenshots,'operations-desktop.png'),fullPage:true});
  await p.getByRole('link',{name:/Plan.*View the scheduler/}).click();
  await p.getByRole('heading',{name:'Upload planner'}).waitFor();
  await p.getByText('Local planning only',{exact:true}).waitFor();
  await p.getByRole('link',{name:'Dashboard',exact:true}).click();
  await p.getByRole('link',{name:/Research.*Find reference videos/}).click();
  await p.getByRole('heading',{name:'Find video references'}).waitFor();
  assert.equal(new URL(p.url()).searchParams.get('tab'),'research');
  await p.getByRole('link',{name:'Dashboard',exact:true}).click();
  await p.getByRole('link',{name:/Make.*Open the local editor/}).click();
  await p.getByRole('heading',{name:'Editing timeline'}).waitFor();
  assert.equal(new URL(p.url()).searchParams.get('tab'),'edit');
  assert.deepEqual(errors,[]);
  console.log('PASS: true dashboard states, context dialog, mobile trapped focus/restore, desktop rail, and honest Scheduler navigation.');
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
