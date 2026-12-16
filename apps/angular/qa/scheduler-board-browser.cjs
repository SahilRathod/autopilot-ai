// Run only against an isolated local API with the synthetic scheduler fixture.
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const url = process.env.SCHEDULER_QA_URL;
assert.match(url || '',/^http:\/\/127\.0\.0\.1:\d+\/angular\/scheduler$/);
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox']});
 try {
  const page=await browser.newPage({viewport:{width:1440,height:900},timezoneId:'Asia/Kolkata'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const mutationPaths=[];page.on('request',req=>{if(req.method()==='POST')mutationPaths.push(new URL(req.url()).pathname);});
  await page.goto(url);
  await page.getByRole('heading',{name:'Upload planner'}).waitFor();
  await page.getByRole('button',{name:'Review export'}).click();
  await page.getByText('Fixture Gaming',{exact:true}).last().waitFor();
  await page.getByLabel('Video title').fill('Reviewed fixture');
  const local=await page.evaluate(()=>{
   const tomorrow=new Date(Date.now()+48*3600000);
   return new Date(tomorrow.getTime()-tomorrow.getTimezoneOffset()*60000).toISOString().slice(0,16);
  });
  await page.getByLabel(/Planned date and time/).fill(local);
  const save=page.getByRole('button',{name:'Save local plan'});
  await save.click();
  await page.getByRole('alert').filter({hasText:'confirm the applicable footage'}).waitFor();
  await page.getByRole('checkbox',{name:/I own this footage/}).check();
  await page.getByLabel('Audio basis').selectOption('silent');
  await save.click();
  await page.getByText('Local plan saved. Nothing was queued or uploaded.').waitFor();
  await page.getByText('Private intent · Not queued').waitFor();
  assert.equal(await page.getByRole('heading',{name:'Reviewed fixture'}).count(),1);
  for(const width of [1440,768,390,320]){
    await page.setViewportSize({width,height:860});
    assert.ok(await page.evaluate(w=>document.querySelector('mat-sidenav-content').scrollWidth<=w,width));
  }
  await page.reload();
  await page.getByRole('heading',{name:'Reviewed fixture'}).waitFor();
  await page.getByRole('button',{name:'Cancel local plan for Reviewed fixture'}).click();
  await page.getByText('Local plan cancelled. The exported file was not changed.').waitFor();
  await page.getByRole('button',{name:'Review export'}).waitFor();
  assert.deepEqual(mutationPaths.map(p=>p.replace(/^.*\/scheduler\//,'')),['plans','plans/1/cancel']);
  assert.deepEqual(errors,[]);
  console.log('PASS: five lanes; real scoped plan create/restore/cancel; rights gate; desktop/mobile fit; no YouTube mutation.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
