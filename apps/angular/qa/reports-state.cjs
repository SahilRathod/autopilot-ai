// Exercise the dashboard controller with an offline YouTube API; this is not browser QA.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const ts = require('typescript');

(async()=>{
  await import('@angular/compiler');
  const {createEnvironmentInjector,runInInjectionContext}=await import('@angular/core');
  const {ActivatedRoute,Router,convertToParamMap}=await import('@angular/router');
  const {BehaviorSubject,Subject}=await import('rxjs');
  const names=[];
  const transpile=(source,name)=>{
    const fixturePath=path.join(__dirname,'.reports-'+process.pid+'-'+name+'.mjs');
    const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,experimentalDecorators:true}});
    fs.writeFileSync(fixturePath,outputText,{flag:'wx'});
    names.push(fixturePath);
    return fixturePath;
  };
  const read=name=>fs.readFileSync(path.join(__dirname,'../src/app',name+'.ts'),'utf8');
  let injector;
  try {
    const apiFile=transpile(read('youtube-api'),'api');
    const scriptStateFile=transpile(read('studio-script-brief-state'),'script-state');
    const source=read('autopilot.component')
      .replace("import { CloudWorkspaceComponent } from './cloud-workspace.component';",'class CloudWorkspaceComponent {}')
      .replace("import { LocalEditorComponent } from './local-editor.component';",'class LocalEditorComponent {}')
      .replace("import { cloudDemo } from './demo-mode';",'const cloudDemo = true;')
      .replace("import { OperationsShellComponent } from './operations-shell.component';",'class OperationsShellComponent {}')
      .replace("import { OperationsDashboardComponent } from './operations-dashboard.component';",'class OperationsDashboardComponent {}')
      .replace("import { YouTubeLibraryComponent } from './youtube-library.component';",'class YouTubeLibraryComponent {}')
      .replace("import { SchedulerBoardComponent } from './scheduler-board.component';",'class SchedulerBoardComponent {}')
      .replace("import { ScriptDraftsComponent } from './script-drafts.component';",'class ScriptDraftsComponent {}')
      .replace("import { StudioScriptBriefComponent } from './studio-script-brief.component';",'class StudioScriptBriefComponent {}')
      .replace("'./studio-script-brief-state'",JSON.stringify(pathToFileURL(scriptStateFile).href))
      .replace("'./youtube-api'",JSON.stringify(pathToFileURL(apiFile).href));
    const {AutopilotComponent}=await import(pathToFileURL(transpile(source,'component')));
    const {YouTubeApi}=await import(pathToFileURL(apiFile));
    let pending,mode='data',remote='fixture',searchPending,growthPending;
    const searches=[];
    const status=()=>({connected:true,analytics_authorized:true,channel:{id:remote}});
    const api={
      status:async()=>status(),
      discover:async(w,c,q,days)=>{
        searches.push([w,c,q,days]);
        if(mode==='searchPending')return new Promise(resolve=>{searchPending=resolve;});
        if(mode==='error')throw new Error('Search unavailable');
        return {results:[],days,order:'viewCount'};
      },
      report:async()=> {
        if(mode==='pending')return new Promise(resolve=>{pending=resolve;});
        if(mode==='error')throw new Error('Fixture provider unavailable');
        return {channel_id:mode==='wrong'?'other':remote,metrics:mode==='empty'?{}:{views:0}};
      },
      editorialGrowth:async()=>{
        if(mode==='pending')return new Promise(resolve=>{growthPending=resolve;});
        return {channel_id:mode==='wrong'?'other':remote,formats:[]};
      },
    };
    injector=createEnvironmentInjector([
      {provide:Router,useValue:{events:new Subject()}},
      {provide:ActivatedRoute,useValue:{queryParamMap:new BehaviorSubject(convertToParamMap({}))}},
      {provide:YouTubeApi,useValue:{api}}
    ]);
    const ui=runInInjectionContext(injector,()=>new AutopilotComponent());
    const tick=()=>new Promise(resolve=>setImmediate(resolve));
    ui.workspace.set(7);
    ui.changeChannel(9);await tick();
    ui.loadReport();await tick();
    assert.equal(ui.report().metrics.views,0);assert.ok(ui.hasReportMetrics());
    mode='empty';ui.loadReport();await tick();
    assert.ok(ui.report());assert.equal(ui.hasReportMetrics(),false);
    mode='wrong';ui.loadReport();await tick();
    assert.equal(ui.report(),null);assert.match(ui.error(),/different channel/);
    mode='error';ui.loadReport();await tick();
    assert.equal(ui.report(),null);assert.match(ui.error(),/provider unavailable/);
    mode='pending';ui.loadReport();await tick();
    assert.equal(ui.pendingAction(),'report');
    remote='new-profile';ui.changeChannel(10);await tick();
    pending({channel_id:'fixture',metrics:{views:123}});await tick();
    assert.equal(ui.report(),null);assert.equal(ui.link().channel.id,'new-profile');
    assert.equal(ui.busy(),false);
    ui.discoveryTopic=' x ';ui.searchReferences();await tick();
    assert.deepEqual(searches,[]);
    mode='data';ui.discoveryTopic=' Forza & rivals ';ui.discoveryDays=30;ui.searchReferences();await tick();
    assert.deepEqual(searches,[[7,10,'Forza & rivals',30]]);
    assert.deepEqual(ui.discovery().results,[]);assert.equal(ui.searchedTopic(),'Forza & rivals');
    mode='error';ui.searchReferences();await tick();
    assert.equal(ui.discovery(),null);assert.match(ui.error(),/Search unavailable/);
    mode='searchPending';ui.searchReferences();await tick();
    assert.equal(ui.pendingAction(),'search');
    ui.changeChannel(11);await tick();
    searchPending({results:[{id:'abcdefghijk'}],days:30,order:'viewCount'});await tick();
    assert.equal(ui.discovery(),null);assert.equal(ui.searchedTopic(),'');
    assert.equal(ui.pendingAction(),null);
    mode='data';ui.loadGrowth();await tick();
    assert.equal(ui.growth().channel_id,'new-profile');
    mode='wrong';ui.loadGrowth();await tick();
    assert.equal(ui.growth(),null);assert.match(ui.error(),/No comparison/);
    mode='pending';ui.loadGrowth();await tick();
    assert.equal(ui.pendingAction(),'growth');
    remote='fresh-profile';ui.changeChannel(12);await tick();
    growthPending({channel_id:'new-profile',formats:[]});await tick();
    assert.equal(ui.growth(),null);assert.equal(ui.link().channel.id,'fresh-profile');
    assert.equal(ui.videoLink('https://elsewhere.invalid'),null);
    console.log('PASS: Studio validates input, handles empty/error responses, and discards stale searches.');
    console.log('PASS: Reports controller handles true zero, empty data, wrong channel, provider failure and stale profile responses.');
  }finally{
    injector?.destroy();
    for(const file of names)fs.unlinkSync(file);
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
