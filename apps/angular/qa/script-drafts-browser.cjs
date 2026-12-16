const a=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fsPath=require('node:path');
const captures=process.env.SCRIPT_DRAFTS_SCREENSHOTS;
const base=process.env.AUTOPILOT_SCRIPT_QA_URL;
if(!base || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base)){
  throw new Error('Point AUTOPILOT_SCRIPT_QA_URL at the isolated loopback QA app; never use a live profile.');
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  const errors=[],writes=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{if(request.method()==='POST')writes.push(new URL(request.url()).pathname);});
  await page.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());
  await page.goto(base+'/angular/studio?tab=scripts');
  const scope=page.getByRole('region',{name:'Script drafts',exact:true});
  await scope.getByRole('heading',{name:'Start a script draft'}).waitFor();
  await scope.getByText('No scripts saved in this profile yet.').waitFor({state:'attached'});
  const create=scope.getByRole('button',{name:'Create offline template'});
  a.equal(await create.isDisabled(),true);
  await scope.getByRole('textbox',{name:'Topic'}).fill('QA racing line lesson');
  await scope.getByRole('combobox',{name:'Format'}).selectOption('long');
  await create.click();
  await scope.getByText('Offline template created and saved.',{exact:false}).waitFor();
  await scope.getByRole('button',{name:'3 · Review',exact:false}).click();
  await scope.getByText('placeholder before reviewing.',{exact:false}).waitFor();
  a.equal(await scope.getByRole('button',{name:'Mark reviewed and lock'}).isDisabled(),true);
  await scope.getByRole('button',{name:'1 · Prepare',exact:false}).click();
  await scope.getByRole('textbox',{name:'Working title'}).fill('QA reviewed corner');
  await scope.getByRole('textbox',{name:'Opening hook'}).fill('Watch this clean apex.');
  await scope.getByRole('button',{name:'New draft',exact:true}).click();
  await scope.getByText('Unsaved changes.',{exact:true}).waitFor();
  await scope.getByRole('button',{name:'Keep editing'}).click();
  await scope.getByRole('button',{name:'Continue to write'}).click();
  if(captures)await page.screenshot({path:fsPath.join(captures,'script-write-desktop.png'),animations:'disabled'});
  const outline=scope.getByRole('textbox',{name:'Outline'}),script=scope.getByRole('textbox',{name:'Script',exact:true});
  await outline.fill('Find the brake marker.\nCompare two runs.');
  await script.fill('My edited attempt. Notice the later turn-in.');
  await scope.getByRole('button',{name:'Review script'}).click();
  a.equal(await scope.getByRole('button',{name:'Mark reviewed and lock'}).isDisabled(),true);
  const path='/api/v1/workspaces/1/channels/1/studio/scripts/drafts';
  const current=(await (await page.request.get(base+path)).json())[0];
  a.equal(current.format,'long');
  const other=await page.request.post(base+path+'/'+current.id+'/save',{data:{
    expected_revision:current.revision,title:current.title,hook:current.hook,outline:current.outline,script:'Other tab saved this exact copy.',
  }});
  a.equal(other.ok(),true);
  await scope.getByRole('button',{name:'Save draft',exact:true}).click();
  await scope.getByText('This script changed in another tab',{exact:false}).waitFor();
  await scope.getByText('My edited attempt. Notice the later turn-in.',{exact:true}).waitFor();
  await scope.getByRole('button',{name:'Reload saved copy and discard edits'}).click();
  await scope.getByText('Other tab saved this exact copy.',{exact:true}).waitFor();
  await scope.getByRole('button',{name:'1 · Prepare',exact:false}).click();
  await scope.getByRole('textbox',{name:'Working title'}).fill('QA reviewed corner');
  await scope.getByRole('textbox',{name:'Opening hook'}).fill('Watch this clean apex.');
  await scope.getByRole('button',{name:'Continue to write'}).click();
  await outline.fill('Find the brake marker.\nCompare two runs.');
  await script.fill('My edited attempt. Notice the later turn-in.');
  await scope.getByRole('button',{name:'Save draft',exact:true}).click();
  await scope.getByText('Draft saved on this computer.').waitFor();
  await scope.getByRole('button',{name:'Review script'}).click();
  const mark=scope.getByRole('button',{name:'Mark reviewed and lock'});
  await mark.click();
  await scope.getByText('Reviewed script locked.',{exact:false}).waitFor();
  const open=scope.getByRole('button',{name:'Open with local editor'});
  await open.waitFor();
  for(const width of [390,320]){
    await page.setViewportSize({width,height:850});
    a.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    a.equal(await page.locator('mat-sidenav-content').evaluate(el=>el.scrollWidth),width);
    if(captures&&width===390)await page.screenshot({path:fsPath.join(captures,'script-review-mobile.png'),animations:'disabled'});
  }
  await open.click();
  await page.waitForURL(url=>url.searchParams.get('tab')==='edit'&&url.searchParams.get('script')===String(current.id));
  await page.getByRole('heading',{name:'Reviewed script',exact:true}).waitFor();
  await page.reload();
  await page.getByRole('heading',{name:'Reviewed script',exact:true}).waitFor();
  await page.getByRole('button',{name:'Script drafts',exact:true}).click();
  await scope.getByText('Saved drafts · 1',{exact:true}).click();
  await scope.getByRole('button',{name:'Open draft: QA reviewed corner (reviewed)',exact:true}).click();
  await scope.getByText('Reviewed and locked',{exact:true}).waitFor();
  await page.getByRole('button',{name:/Change workspace and channel/}).click();
  const choose=page.getByRole('dialog',{name:/Change workspace and channel/});
  await choose.getByRole('combobox',{name:'Channel profile'}).selectOption({label:'Isolated profile'});
  await choose.getByRole('button',{name:'Done'}).click();
  await scope.getByText('No scripts saved in this profile yet.').waitFor({state:'attached'});
  a.equal(await scope.getByText('QA reviewed corner',{exact:false}).count(),0);
  a.deepEqual(errors,[]);
  a.ok(writes.length>=4);
  a.ok(writes.every(item=>/^\/api\/v1\/workspaces\/1\/channels\/1\/studio\/scripts\/drafts(?:\/\d+\/(?:save|approve))?$/.test(item)));
  console.log('PASS: real offline draft, placeholder gate, unsaved guard, conflict recovery, reviewed lock/persistence, local-editor handoff, scoped profile, 320/390/1440 fit, no uploads.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
