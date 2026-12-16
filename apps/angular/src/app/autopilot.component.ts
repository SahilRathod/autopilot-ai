import { LocalEditorComponent } from './local-editor.component';
import { SchedulerBoardComponent } from './scheduler-board.component';
import { ScriptDraftsComponent } from './script-drafts.component';
import { StudioScriptBriefComponent } from './studio-script-brief.component';
import { scriptId } from './studio-script-brief-state';
import { CloudWorkspaceComponent } from './cloud-workspace.component';
import { cloudDemo } from './demo-mode';
import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { YouTubeLibraryComponent } from './youtube-library.component';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { OperationsShellComponent } from './operations-shell.component';
import { OperationsDashboardComponent } from './operations-dashboard.component';
import { consentUrl, metric, reportLabels, type ChannelReport, type Discovery, type EditorialGrowth, type ReportMetric, type LinkStatus, type Profile, type Snapshot, YouTubeApi } from './youtube-api';

@Component({
  selector:'app-autopilot', standalone:true, imports:[DatePipe,FormsModule,RouterLink,RouterOutlet,CloudWorkspaceComponent,MatButtonModule,YouTubeLibraryComponent,MatProgressBarModule,OperationsShellComponent,OperationsDashboardComponent,LocalEditorComponent,SchedulerBoardComponent,ScriptDraftsComponent,StudioScriptBriefComponent],
  templateUrl:'./autopilot.component.html',
})
export class AutopilotComponent {
  private router=inject(Router);
  private route=inject(ActivatedRoute);
  private api=inject(YouTubeApi).api;
  readonly cloudDemo=cloudDemo;
  readonly view=signal('dashboard');
  readonly workspaces=signal<Profile[]>([]);
  readonly channels=signal<Profile[]>([]);
  readonly workspace=signal<number|null>(null);
  readonly channel=signal<number|null>(null);
  readonly link=signal<LinkStatus|null>(null);
  readonly data=signal<Snapshot|null>(null);
  readonly discovery=signal<Discovery|null>(null);
  readonly studioMode=signal<'local'|'references'|'scripts'>('local');
  readonly activeScript=signal<number|null>(null);
  readonly editorScope=computed(()=>{
    const workspace=this.workspace(),channel=this.channel();
    return workspace===null||channel===null ? [] : [{workspace,channel,key:workspace+':'+channel}];
  });
  readonly searchedTopic=signal('');
  discoveryTopic='';
  discoveryDays:7|30=7;
  readonly report=signal<ChannelReport|null>(null);
  readonly growth=signal<EditorialGrowth|null>(null);
  readonly reportAuth=signal('');
  readonly reportNotice=signal('');
  readonly reportKeys=Object.keys(reportLabels) as ReportMetric[];
  readonly reportLabels=reportLabels;
  readonly hasReportMetrics=computed(()=>this.reportKeys.some(key=>{
    const value=this.report()?.metrics[key];
    return typeof value==='number'&&Number.isFinite(value);
  }));
  readonly busy=signal(false);
  readonly pendingAction=signal<'search'|'report'|'growth'|null>(null);
  readonly error=signal('');
  readonly authorization=signal('');
  readonly message=signal('');
  readonly forgetOffer=signal(false);
  readonly number=metric;
  readonly connected=computed(()=>this.link()?.connected===true);
  readonly connectionSettingsOverride=signal<boolean|null>(null);
  readonly connectionSettingsVisible=computed(()=>this.connectionSettingsOverride() ?? !this.connected());
  readonly connectionState=computed(()=>{
    if(this.connected())return 'YouTube read only';
    if(this.busy()&&!this.link())return 'Checking connection';
    if(this.error()&&!this.link())return 'Status unavailable';
    return this.channel()?'Not linked':'No channel';
  });
  private sequence=0;
  setupName=''; profileName=''; niche='';
  constructor(){
    this.router.events.pipe(filter(x=>x instanceof NavigationEnd),takeUntilDestroyed()).subscribe(()=>{
      const next=this.route.firstChild?.snapshot.data['view']??'dashboard';
      if(next!==this.view())this.connectionSettingsOverride.set(null);
      this.view.set(next);
    });
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params=>{
      const tab=params.get('tab');
      this.studioMode.set(tab==='scripts'?'scripts':tab==='research'?'references':'local');
      this.activeScript.set(scriptId(params.get('script')));
    });
    if(!cloudDemo)void this.reload();
  }
  private errorText(e:unknown){return e instanceof Error ? e.message : 'Unexpected request failure.';}
  private clearSelection(){this.connectionSettingsOverride.set(null);this.link.set(null);this.discovery.set(null);this.searchedTopic.set('');this.discoveryTopic='';this.data.set(null);this.report.set(null);this.growth.set(null);this.reportAuth.set('');this.reportNotice.set('');this.authorization.set('');this.forgetOffer.set(false);this.message.set('');this.error.set('');}
  private async execute(task:(id:number)=>Promise<void>, action:'search'|'report'|'growth'|null=null){
    const id=++this.sequence;this.busy.set(true);this.pendingAction.set(action);this.error.set('');
    try{ await task(id); }
    catch(e){if(id===this.sequence)this.error.set(this.errorText(e));}
    finally{if(id===this.sequence){this.pendingAction.set(null);this.busy.set(false);}}
  }
  async reload(){
    await this.execute(async id=>{
      const list=await this.api.workspaces();if(id!==this.sequence)return;
      this.workspaces.set(list);
      const w=list.find(p=>p.id===this.workspace())?.id??list[0]?.id??null;
      await this.loadWorkspace(w,id);
    });
  }
  changeWorkspace(w:number){void this.execute(id=>this.loadWorkspace(w,id));}
  private async loadWorkspace(w:number|null,id:number){
    const previous=this.workspace()===w?this.channel():null;
    this.workspace.set(w);this.channel.set(null);this.channels.set([]);this.clearSelection();
    if(w===null)return;
    const rows=await this.api.channels(w);if(id!==this.sequence)return;
    this.channels.set(rows);
    await this.loadChannel(w,rows.find(c=>c.id===previous)?.id??rows[0]?.id??null,id);
  }
  changeChannel(c:number){
    const w=this.workspace();if(w===null)return;
    void this.execute(id=>this.loadChannel(w,c,id));
  }
  private async loadChannel(w:number,c:number|null,id:number){
    this.channel.set(c);this.clearSelection();
    if(c===null)return;
    const result=await this.api.status(w,c);if(id!==this.sequence)return;
    this.link.set(result);
  }
  refresh(){
    const w=this.workspace(),c=this.channel();if(w===null||c===null)return;
    void this.execute(async id=>{
      this.message.set('');this.authorization.set('');this.forgetOffer.set(false);
      const status=await this.api.status(w,c);if(id!==this.sequence)return;
      if(!status.connected||this.data()?.channel.id!==status.channel?.id){this.data.set(null);}
      if(!status.connected||this.link()?.channel?.id!==status.channel?.id){this.discovery.set(null);this.searchedTopic.set('');}
      if(!status.analytics_authorized||this.report()?.channel_id!==status.channel?.id)this.report.set(null);
      if(!status.analytics_authorized||this.growth()?.channel_id!==status.channel?.id)this.growth.set(null);
      this.link.set(status);
      if(!status.connected){this.message.set('No connection saved. Finish Google consent or start a new connection.');return;}
      const snapshot=await this.api.snapshot(w,c);if(id!==this.sequence)return;
      if(snapshot.channel.id!==status.channel?.id){this.data.set(null);throw new Error('YouTube returned a different channel. No data was displayed.');}
      this.data.set(snapshot);
      this.message.set('YouTube data refreshed.');
    });
  }
  setStudioMode(mode:'local'|'references'|'scripts'){
    if(this.studioMode()===mode)return;
    void this.router.navigate([],{relativeTo:this.route,queryParams:{tab:mode==='references'?'research':mode==='scripts'?'scripts':'edit'},queryParamsHandling:'merge'});
  }
  openScriptInEditor(id:number){
    if(!Number.isSafeInteger(id)||id<1)return;
    void this.router.navigate([],{relativeTo:this.route,queryParams:{tab:'edit',script:id},queryParamsHandling:'merge'});
  }
  clearScriptInEditor(){
    void this.router.navigate([],{relativeTo:this.route,queryParams:{script:null},queryParamsHandling:'merge'});
  }
  searchReferences(){
    const w=this.workspace(),c=this.channel(),q=this.discoveryTopic.trim(),days=this.discoveryDays;
    if(w===null||c===null||!this.connected()||this.busy()||q.length<2||q.length>100||
      (days!==7&&days!==30))return;
    void this.execute(async id=>{
      this.discovery.set(null);this.searchedTopic.set('');
      const result=await this.api.discover(w,c,q,days);
      if(id!==this.sequence)return;
      this.searchedTopic.set(q);this.discovery.set(result);
    },'search');
  }
  openAnalytics(){
    const w=this.workspace(),c=this.channel(),link=this.link();
    if(w===null||c===null||!link?.connected||!link.windows_supported||!link.configured||
      link.analytics_authorized||link.upload_authorized||link.manage_authorized)return;
    void this.execute(async id=>{
      this.reportAuth.set('');this.reportNotice.set('');
      const result=await this.api.authorizeAnalytics(w,c);
      if(id===this.sequence)this.reportAuth.set(consentUrl(result.authorization_url,true));
    });
  }
  loadReport(){
    const w=this.workspace(),c=this.channel();
    if(w===null||c===null)return;
    void this.execute(async id=>{
      this.report.set(null);this.reportNotice.set('');
      const status=await this.api.status(w,c);
      if(id!==this.sequence)return;
      const expected=this.link()?.channel?.id;
      if(expected&&status.connected&&expected!==status.channel?.id){
        this.clearSelection();
        throw new Error('This profile changed. Check the YouTube connection before loading a report.');
      }
      this.link.set(status);
      if(!status.analytics_authorized||this.growth()?.channel_id!==status.channel?.id)this.growth.set(null);
      if(!status.connected||!status.channel){this.reportAuth.set('');return;}
      if(!status.analytics_authorized){this.reportNotice.set('Analytics permission is not active yet. Complete Google consent or restart authorization.');return;}
      this.reportAuth.set('');
      const report=await this.api.report(w,c);
      if(id!==this.sequence)return;
      if(report.channel_id!==status.channel.id)throw new Error('YouTube returned a different channel. No report was displayed.');
      this.report.set(report);
    },'report');
  }
  loadGrowth(){
    const w=this.workspace(), c=this.channel(), link=this.link();
    if(w===null||c===null||!link?.connected||!link.analytics_authorized||!link.channel||this.busy())return;
    const expected=link.channel.id;
    void this.execute(async id=>{
      this.growth.set(null);
      const value=await this.api.editorialGrowth(w,c);
      if(id!==this.sequence)return;
      if(value.channel_id!==expected)throw new Error('YouTube returned a different channel. No comparison was displayed.');
      this.growth.set(value);
    },'growth');
  }
  startConnect(){
    const w=this.workspace(),c=this.channel();if(w===null||c===null||!this.link()?.configured||!this.link()?.windows_supported)return;
    void this.execute(async id=>{
      this.authorization.set('');this.message.set('');
      const task=await this.api.connect(w,c);
      if(id===this.sequence)this.authorization.set(consentUrl(task.authorization_url,true));
    });
  }
  removeLink(localOnly=false){
    const w=this.workspace(),c=this.channel();if(w===null||c===null)return;
    const title=this.link()?.channel?.title??'this channel';
    if(!window.confirm(localOnly?'Remove the saved link for '+title+' from this laptop? Remove access in your Google account separately.':
      'Disconnect '+title+' and revoke its Autopilot Google connection?'))return;
    void this.execute(async id=>{
      this.forgetOffer.set(false);
      try{ if(localOnly)await this.api.forget(w,c);else await this.api.disconnect(w,c); }
      catch(e){ if(!localOnly&&id===this.sequence)this.forgetOffer.set(true); throw e; }
      if(id===this.sequence){
        await this.loadChannel(w,c,id);
        if(id===this.sequence)this.message.set(localOnly?'Local link removed. Revoke app access separately in your Google account.':'YouTube disconnected.');
      }
    });
  }
  createWorkspace(){
    const name=this.setupName.trim();if(!name)return;
    void this.execute(async id=>{
      const w=await this.api.newWorkspace(name);if(id!==this.sequence)return;
      this.workspaces.update(r=>[...r,w]);this.setupName='';await this.loadWorkspace(w.id,id);
    });
  }
  createProfile(){
    const w=this.workspace(),title=this.profileName.trim(),niche=this.niche.trim();
    if(w===null||!title||!niche)return;
    void this.execute(async id=>{
      const c=await this.api.newProfile(w,title,niche);if(id!==this.sequence)return;
      this.channels.update(r=>[...r,c]);this.profileName='';this.niche='';await this.loadChannel(w,c.id,id);
    });
  }
  videoLink(id:string){return /^[a-zA-Z0-9_-]{11}$/.test(id)?'https://www.youtube.com/watch?v='+id:null;}
  channelLink(id:string){return /^UC[a-zA-Z0-9_-]{22}$/.test(id)?'https://www.youtube.com/channel/'+id:null;}
}
