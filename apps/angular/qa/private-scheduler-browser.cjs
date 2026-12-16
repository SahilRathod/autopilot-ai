const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const base=process.env.SCHEDULER_QA_URL;
const mode=process.env.PRIVATE_SCHEDULER_MODE??'enabled';
assert.match(base??'',/^http:\/\/127\.0\.0\.1:\d+\/angular\/scheduler$/);
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox']});
 const page=await b.newPage({viewport:{width:1440,height:900},timezoneId:'Asia/Kolkata'});
 const errors=[],mutations=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>{if(r.method()==='POST')mutations.push(r.url().split('/scheduler/').at(-1));});
 try{
  await page.goto(base);
  const open=page.getByRole('button',{name:'Review private upload',exact:true});
  await page.getByRole('heading',{name:'A clip',exact:true}).waitFor();
  if(mode==='off'){
    assert.equal(await open.count(),0);
    await page.getByText('Local planning only',{exact:true}).waitFor();
    assert.deepEqual(mutations,[]);
    return console.log('PASS: default off retains local planning.');
  }
  await open.click();
  const modal=page.getByRole('dialog');
  await modal.waitFor();
  await modal.getByText('fixture.mp4',{exact:false}).waitFor();
  assert.match(await modal.getByText('Channel ID:',{exact:false}).innerText(),/fixture-account/);
  if(process.env.SCHEDULER_CAPTURE)await page.screenshot({path:process.env.SCHEDULER_CAPTURE});
  for(const width of [1440,390,320]){
   await page.setViewportSize({width,height:850});
   const geometry=await modal.evaluate((d,w)=>({fit:d.scrollWidth<=d.clientWidth+1,right:d.getBoundingClientRect().right<=w+1}),width);
   assert.deepEqual(geometry,{fit:true,right:true});
  }
  await page.keyboard.press('Escape');
  await modal.waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.activeElement?.textContent.trim()==='Review private upload');
  await open.click();
  const verify=modal.getByRole('button',{name:'Verify file for review'});
  assert(await verify.isDisabled());
  await modal.getByLabel('Made for kids?').selectOption('no');
  await modal.getByLabel('Category').selectOption('20');
  await verify.click();
  const queue=modal.getByRole('button',{name:'Queue private upload'});
  await queue.waitFor();
  assert(await queue.isDisabled());
  const check=modal.getByRole('checkbox',{name:/approve this exact file/});
  await check.check();
  await modal.getByRole('button',{name:'Change upload options'}).click();
  await verify.click();
  await queue.waitFor();
  assert(await queue.isDisabled());
  await check.check();

  if(mode==='lost'){
   await page.route('**/scheduler/private/*/queue', async route=>{
     const result=await route.fetch();
     assert.equal(result.status(),202);
     await route.abort();
   });
  }
  await queue.dblclick();
  await modal.waitFor({state:'hidden'});
  await page.getByText('Queued privately',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Cancel private transfer'}).click();
  await page.getByText('Private transfer cancelled',{exact:true}).waitFor();
  assert.deepEqual(mutations,['private/1/review','private/1/review','private/1/queue','private/1/cancel']);
  assert.deepEqual(errors,[]);
  console.log('PASS: exact private review, checkbox reset, one POST, queue/status/cancel; '+mode);
 }finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
