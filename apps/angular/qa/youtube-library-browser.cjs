const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs=require('node:fs');
const path=require('node:path');
const files=path.resolve(process.argv[2]||'dist/ng-tailadmin/browser');
const screenshots=process.env.YOUTUBE_SCREENSHOTS;
const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect width="160" height="90" fill="#28234a"/><circle cx="120" cy="26" r="17" fill="#f59071"/><path d="M0 75l58-45 32 27 20-15 50 42v6H0" fill="#776baa"/><path d="M24 73h77l-12-13H44Z" fill="#ff715f"/></svg>';
const videos=[
 {id:'Abcdefghij1',title:'Last corner, first place',published_at:'2026-12-14T18:00:00Z',privacy:'public',views:'12804',likes:'684',comments:'37',duration:'PT43S',thumbnail_url:'https://i.ytimg.com/vi/Abcdefghij1/hqdefault.jpg',description:'Original night rally footage and the finish-line replay.',tags:['Racing','Night rally'],definition:'hd',captions:false,category_id:'20',upload_status:'processed'},
 {id:'Abcdefghij2',title:'How I held the final zone',published_at:'2026-12-10T18:00:00Z',privacy:'unlisted',views:'0',likes:null,comments:null,duration:'PT8M16S',thumbnail_url:'https://i.ytimg.com/vi/Abcdefghij2/hqdefault.jpg',description:'',tags:[],captions:null,upload_status:null},
 {id:'Abcdefghij3',title:'Underground base build',published_at:null,privacy:'private',views:null,likes:'0',comments:null,thumbnail_url:'https://i.ytimg.com/vi/Abcdefghij1/hqdefault.jpg',publish_at:'2027-01-02T18:00:00Z',description:'Private example.\n<img src=x onerror=alert(1)>'},
];
const snapshot={fetched_at:'2026-12-17T00:00:00Z',channel:{id:'UC_a',title:'Example Gaming',subscribers:14,views:5000,public_videos:17},videos,more_uploads:true};
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox']});
 try{
  const p=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  const errors=[], thumbnails=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',async r=>{
    const u=new URL(r.request().url()), k=u.pathname;
    if(u.hostname==='fonts.googleapis.com')return r.fulfill({contentType:'text/css',body:''});
    if(u.hostname==='i.ytimg.com') {
      thumbnails.push(k);
      return k.includes('Abcdefghij2')?r.fulfill({status:404}):r.fulfill({contentType:'image/svg+xml',body:svg});
    }
    if(u.host!=='fixture.test')return r.abort();
    if(k.startsWith('/api/')){
      if(k.endsWith('/workspaces'))return r.fulfill({json:[{id:1,name:'Creator workspace'}]});
      if(k.endsWith('/channels'))return r.fulfill({json:[{id:1,name:'Example Gaming'},{id:2,name:'Unlinked profile'}]});
      if(k.endsWith('/insights'))return r.fulfill({json:snapshot});
      return r.fulfill({json:{configured:true,windows_supported:true,connected:k.endsWith('/1/youtube'),analytics_authorized:true,upload_authorized:false,manage_authorized:false,channel:k.endsWith('/1/youtube')?{id:'UC_a',title:'Example Gaming'}:null}});
    }
    const rel=k.replace(/^\/angular\//,'');
    const f=path.join(files,rel?.includes('.')?rel:'index.html');
    return fs.existsSync(f)?r.fulfill({path:f}):r.fulfill({status:404});
  });
  await p.goto('http://fixture.test/angular/youtube');
  await p.getByRole('heading',{name:'YouTube library'}).waitFor();
  await p.getByText('Sync YouTube data',{exact:true}).click();
  await p.getByRole('table',{name:'Recent uploads'}).waitFor();
  const desktop=p.getByRole('region',{name:'Selected video'});
  await desktop.getByRole('heading',{name:videos[0].title}).waitFor();
  const firstDetails=p.getByRole('button',{name:'Details for '+videos[0].title});
  assert.equal((await firstDetails.textContent()).trim(),'Details','The details action label stays the same for the selected row');
  assert.equal(await firstDetails.getAttribute('aria-current'),'true');
  assert.equal(await firstDetails.getAttribute('aria-pressed'),null);
  assert.equal(await firstDetails.getAttribute('aria-controls'),'selected-video-panel');
  await desktop.getByText('Not available',{exact:true}).waitFor();
  await desktop.getByText('Processed',{exact:true}).waitFor();
  await desktop.getByText('0:43',{exact:true}).waitFor();
  assert.equal(await desktop.locator('.description img').count(),0);
  assert.equal(await desktop.getByRole('link',{name:/Open on YouTube/}).getAttribute('href'),'https://www.youtube.com/watch?v=Abcdefghij1');
  await p.waitForFunction(()=>[...document.querySelectorAll('img')].some(x=>x.complete && x.naturalWidth>0));
  assert.ok(thumbnails.some(value=>value.includes('Abcdefghij1')));
  assert.equal(await p.locator('tbody tr').count(),3);
  assert.equal(await p.locator('tbody tr').nth(0).locator('app-youtube-video-thumbnail').evaluate(el=>Math.round(el.getBoundingClientRect().width)),136);
  await p.getByRole('button',{name:'Connection settings'}).click();
  await p.getByRole('heading',{name:'Connection controls'}).waitFor();
  await p.getByText('Read-only Analytics access is linked.').waitFor();
  await p.getByRole('button',{name:'Connection settings'}).click();
  const fit=async(width)=>{
    await p.setViewportSize({width,height:900});
    await p.waitForFunction(size=>document.documentElement.scrollWidth<=size && document.querySelector('mat-sidenav-content').scrollWidth<=size,width,{timeout:2000});
  };
  await fit(1440);
  if(screenshots)await p.screenshot({path:path.join(screenshots,'youtube-library-desktop.png'),fullPage:true,animations:'disabled'});
  await desktop.getByRole('button',{name:'Close details'}).click();
  await desktop.waitFor({state:'hidden'});
  await p.waitForFunction(name=>document.activeElement?.getAttribute('aria-label')===name,'Details for '+videos[0].title,{timeout:2500});
  await firstDetails.click();
  await desktop.getByRole("heading",{name:videos[0].title}).waitFor();
  const beforeFilter=(await p.getByRole('table',{name:'Recent uploads'}).boundingBox()).width;
  await p.getByRole('searchbox',{name:'Search videos'}).fill('final');
  await p.getByText('1 of 3 fetched',{exact:false}).waitFor();
  assert.equal(await p.locator('tbody tr').count(),1);
  await desktop.getByText('Selected video is hidden by the current filters.',{exact:true}).waitFor();
  assert.equal((await p.getByRole('table',{name:'Recent uploads'}).boundingBox()).width,beforeFilter,'Filtering must not change table width');
  assert.equal(await desktop.getByRole('heading',{name:videos[0].title}).count(),0,'Filtered details must not stay visible');
  await p.getByRole('button',{name:'Reset',exact:true}).click();
  await desktop.getByRole('heading',{name:videos[0].title}).waitFor();
  const secondDetails=p.getByRole('button',{name:'Details for '+videos[1].title});
  await secondDetails.click();
  await p.getByText('Showing details for '+videos[1].title+'.',{exact:true}).waitFor({state:'attached'});
  assert.equal(await secondDetails.getAttribute('aria-current'),'true');
  await p.getByRole('searchbox',{name:'Search videos'}).fill('corner');
  await desktop.getByText('Selected video is hidden by the current filters.',{exact:true}).waitFor();
  await p.getByRole('button',{name:'Reset',exact:true}).click();
  await desktop.getByRole('heading',{name:videos[1].title}).waitFor();
  await p.getByRole('combobox',{name:'Visibility',exact:true}).selectOption('private');
  await p.getByText('1 of 3 fetched',{exact:false}).waitFor();
  await p.getByRole('button',{name:'Details for '+videos[2].title}).click();
  await desktop.getByText('Scheduled by YouTube',{exact:true}).waitFor();
  assert.equal(await desktop.locator('.description img').count(),0);
  assert.match(await desktop.locator('.description').textContent(),/<img src=x onerror=/);
  assert.equal(await desktop.locator('img').count(),0,'Other video ID cannot supply this video image');
  await p.getByRole('button',{name:'Reset',exact:true}).click();
  await p.getByRole('combobox',{name:'Video date',exact:true}).selectOption('7');
  await p.getByText('2 of 3 fetched',{exact:false}).waitFor();
  await p.getByRole('combobox',{name:'Sort by',exact:true}).selectOption('oldest');
  await p.waitForFunction(()=>document.querySelector('tbody tr')?.textContent?.includes('How I held'));
  await p.getByRole('button',{name:'Reset',exact:true}).click();
  for (const width of [390,320]){
    await fit(width);
    await desktop.waitFor({state:'hidden'});
    const open=p.getByRole('button',{name:'Details for '+videos[1].title});
    assert.equal(await open.getAttribute('aria-haspopup'),'dialog');
    assert.ok(await open.evaluate(el=>{
      const rect=el.getBoundingClientRect(), cell=el.closest('td').getBoundingClientRect();
      return rect.height>=44 && rect.left>=cell.left && rect.right<=cell.right+1;
    }), 'Mobile action target is at least 44px tall and fits its column');
    if(screenshots&&width===390)await p.screenshot({path:path.join(screenshots,'youtube-library-mobile.png'),fullPage:true,animations:'disabled'});
    await open.focus();await p.keyboard.press('Enter');
    const detail=p.getByRole('dialog',{name:'Video details: '+videos[1].title});
    await detail.getByRole('heading',{name:videos[1].title}).waitFor();
    await detail.getByText('No description.',{exact:true}).waitFor();
    assert.equal(await detail.locator('dd').getByText('0',{exact:true}).count(),1);
    assert.equal(await detail.getByText('Not provided',{exact:true}).count(),4);
    if(screenshots&&width===390)await p.screenshot({path:path.join(screenshots,'youtube-library-mobile-details.png'),animations:'disabled'});
    await p.keyboard.press('Escape');
    await detail.waitFor({state:'hidden'});
    await p.waitForFunction(name=>document.activeElement?.getAttribute('aria-label')===name,'Details for '+videos[1].title,{timeout:2500});
  }
  await p.getByRole('button',{name:/Change workspace and channel/}).click();
  const dialog=p.getByRole('dialog',{name:/Change workspace and channel/});
  await dialog.getByRole('combobox',{name:'Channel profile'}).selectOption({label:'Unlinked profile'});
  await dialog.getByRole('button',{name:'Done'}).click();
  await p.getByText('Connect a YouTube channel to see recent uploads.').waitFor();
  assert.equal(await p.getByText(videos[0].title,{exact:true}).count(),0);
  const connect=p.getByRole('button',{name:'Connect YouTube',exact:true});
  await connect.waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS: thumbnail-first Material table, actual thumbnail response, scoped CDN fallback, filters/sorting/scheduled info, stale-profile isolation, 320/390/1440 fit, keyboard details and focus restore.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
