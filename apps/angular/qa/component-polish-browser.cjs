const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const path=require('node:path');
const files=path.resolve(process.argv[2]||'dist/ng-tailadmin/browser');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox']});
 try {
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  let fixtureWorkspace=false;
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.hostname!=='fixture.test')return route.abort();
   if(u.pathname.startsWith('/api/')){
    if(u.pathname.endsWith('/workspaces'))return route.fulfill({json:fixtureWorkspace?[{id:1,name:'QA workspace'}]:[]});
    if(u.pathname.endsWith('/channels'))return route.fulfill({json:[{id:1,name:'Fixture gaming'}]});
    if(u.pathname.endsWith('/insights/report'))return route.fulfill({json:{channel_id:'fixture',start_date:'2026-11-16',end_date:'2026-12-13',fetched_at:'2026-12-15T00:00:00Z',metrics:{views:0,averageViewPercentage:37.5}}});
    if(u.pathname.endsWith('/insights/editorial-growth'))return route.fulfill({json:{channel_id:'fixture',time_zone:'America/Los_Angeles',
      previous:{start_date:'2026-11-30',end_date:'2026-12-06'},recent:{start_date:'2026-12-07',end_date:'2026-12-13'},
      formats:[{content_type:'SHORTS',previous:{engagedViews:0,averageViewPercentage:null,reported_days:1},
        latest:{engagedViews:12,averageViewPercentage:40.5,reported_days:7},comparison_ready:false}]}});
    if(u.pathname.endsWith('/scheduler/plans')||u.pathname.endsWith('/scheduler/eligible-exports'))return route.fulfill({json:[]});
    return route.fulfill({json:{configured:true,windows_supported:true,connected:true,analytics_authorized:true,channel:{id:'fixture',title:'Fixture gaming'}}});
   }
   return route.fulfill({path:path.join(files,path.extname(u.pathname)?u.pathname.replace(/^\/angular\//,''):'index.html')});
  });
  await page.goto('http://fixture.test/angular/channels');
  const name=page.getByRole('textbox',{name:'Workspace name'});
  const create=page.getByRole('button',{name:'Create workspace'});
  await name.waitFor();
  assert.equal(await name.getAttribute('aria-describedby'),'studio-workspace-hint');
  assert.equal(await create.isDisabled(),true);
  assert.ok((await name.boundingBox()).height>=44);
  assert.equal(await name.evaluate(el=>getComputedStyle(el).borderColor),'rgb(142, 133, 158)');
  await name.fill('Test workspace');
  await create.focus();
  assert.equal(await create.isEnabled(),true);
  assert.ok((await create.boundingBox()).height>=44);
  fixtureWorkspace=true;
  await page.goto('http://fixture.test/angular/reports');
  const load=page.getByRole('button',{name:'Load 28-day report'});
  await load.waitFor();
  assert.ok((await load.boundingBox()).height>=44);
  await page.keyboard.press('Tab');
  await load.click();
  await page.getByRole('region',{name:'YouTube Analytics metrics'}).waitFor();
  assert.ok(await page.getByRole('cell',{name:'0',exact:true}).isVisible());
  assert.ok(await page.getByRole('cell',{name:'37.5',exact:true}).isVisible());
  await page.getByRole('button',{name:'Compare two weeks'}).click();
  const comparison=page.getByRole('region',{name:'Weekly format comparison'});
  await comparison.getByText('Incomplete data').waitFor();
  assert.ok(await comparison.getByText('0 engaged views').isVisible());
  assert.ok(await comparison.getByText('40.5% viewed').isVisible());
  for(const width of [320,390,768,1440]){
   await page.setViewportSize({width,height:844});
   assert.ok(await page.evaluate(w=>document.querySelector('mat-sidenav-content').scrollWidth<=w,width));
  }
  await page.goto('http://fixture.test/angular/scheduler');
  await page.getByText('Local planning only').waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS: Channels hints and disabled/active states, native and Material control heights, Reports data and 320–1440 reflow, honest Scheduler.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
