import { CloudWorkspaceComponent } from './cloud-workspace.component';
import { cloudDemo } from './demo-mode';
import { DatePipe } from '@angular/common';
import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SidebarService } from './core/services/sidebar.service';
import { consentUrl, metric, type LinkStatus, type Profile, type Snapshot, YouTubeApi } from './youtube-api';

@Component({
  selector:'app-autopilot', standalone:true, imports:[DatePipe,FormsModule,RouterLink,RouterLinkActive,RouterOutlet,CloudWorkspaceComponent],
  templateUrl:'./autopilot.component.html',
})
export class AutopilotComponent {
  private router=inject(Router);
  private route=inject(ActivatedRoute);
  private api=inject(YouTubeApi).api;
  sidebar=inject(SidebarService);
  readonly cloudDemo=cloudDemo;
  readonly view=signal('dashboard');
  readonly items=[['dashboard','Dashboard','⌂'],['youtube','YouTube','▷'],['studio','Studio','◇'],['reports','Reports','≡'],['scheduler','Scheduler','▦'],['channels','Channels','◉']] as const;
  readonly milestones:Record<string,{title:string;body:string;list:string[]}>={
    studio:{title:'Studio',body:'Three creation workflows, one copyright review before scheduling.',list:['Manual editing for your media','AI video generation','Pasted YouTube URL or Trending discovery → rights-cleared footage','Copyright Check for footage and audio']},
    reports:{title:'Reports, analysis & growth',body:'Understand what moved your channel and decide what to make next.',list:['YouTube Analytics consent is separate','Compare results by video format when YouTube provides it','Editorial recommendations and monetization progress']},
    scheduler:{title:'Upload scheduler',body:'A Kanban board for approved content, not an automatic upload switch.',list:['Planned','In Studio','Ready for review','Scheduled','Published','Failed / Retry']},
  };
  readonly workspaces=signal<Profile[]>([]);
  readonly channels=signal<Profile[]>([]);
  readonly workspace=signal<number|null>(null);
  readonly channel=signal<number|null>(null);
  readonly link=signal<LinkStatus|null>(null);
  readonly data=signal<Snapshot|null>(null);
  readonly busy=signal(false);
  readonly error=signal('');
  readonly authorization=signal('');
  readonly message=signal('');
  readonly mobileOpen=signal(false);
  readonly forgetOffer=signal(false);
  readonly number=metric;
  readonly connected=computed(()=>this.link()?.connected===true);
  private sequence=0;
  setupName=''; profileName=''; niche='';
  constructor(){
    this.router.events.pipe(filter(x=>x instanceof NavigationEnd),takeUntilDestroyed()).subscribe(()=>{
      this.view.set(this.route.firstChild?.snapshot.data['view']??'dashboard');
      this.closeNav();
    });
    this.sidebar.isMobileOpen$.pipe(takeUntilDestroyed()).subscribe(v=>this.mobileOpen.set(v));
    if(!cloudDemo)void this.reload();
  }
  skipToMain(event:Event){event.preventDefault();document.getElementById('autopilot-main')?.focus();}
  closeNav(){this.sidebar.setMobileOpen(false);}
  @HostListener('document:keydown.escape') escape(){this.closeNav();}
  private errorText(e:unknown){return e instanceof Error ? e.message : 'Unexpected request failure.';}
  private clearSelection(){this.link.set(null);this.data.set(null);this.authorization.set('');this.forgetOffer.set(false);this.message.set('');this.error.set('');}
  private async execute(task:(id:number)=>Promise<void>){
    const id=++this.sequence;this.busy.set(true);this.error.set('');
    try{ await task(id); }
    catch(e){if(id===this.sequence)this.error.set(this.errorText(e));}
    finally{if(id===this.sequence)this.busy.set(false);}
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
      this.link.set(status);
      if(!status.connected){this.message.set('No connection saved. Finish Google consent or start a new connection.');return;}
      const snapshot=await this.api.snapshot(w,c);if(id!==this.sequence)return;
      if(snapshot.channel.id!==status.channel?.id){this.data.set(null);throw new Error('YouTube returned a different channel. No data was displayed.');}
      this.data.set(snapshot);
      this.message.set('YouTube data refreshed.');
    });
  }
  startConnect(){
    const w=this.workspace(),c=this.channel();if(w===null||c===null||!this.link()?.configured||!this.link()?.windows_supported)return;
    void this.execute(async id=>{
      this.authorization.set('');this.message.set('');
      const task=await this.api.connect(w,c);
      if(id===this.sequence)this.authorization.set(consentUrl(task.authorization_url));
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
