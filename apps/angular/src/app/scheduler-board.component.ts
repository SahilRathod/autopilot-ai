import { DatePipe } from '@angular/common';
import { Component, computed, effect, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { PrivateUploadInspectorComponent, type PrivateUploadInspectorApproval } from './private-upload-inspector.component';
import { schedulerClient, scheduledUtc, reviewMatches, transferLabel, type ReadyExport, type LocalPlan, type PlanInput,
  type TransferInputs, type FrozenReview, type TransferPlan, type TransferReceipt, type TransferCollection } from './scheduler-board-state';

@Component({
  selector:'app-scheduler-board', standalone:true, imports:[DatePipe, FormsModule, MatButtonModule, RouterLink, PrivateUploadInspectorComponent],
  templateUrl:'./scheduler-board.component.html',styleUrl:'./scheduler-board.component.css'
})
export class SchedulerBoardComponent {
  readonly workspace=input<number|null>(null);
  readonly channel=input<number|null>(null);
  readonly destination=input<string|null>(null);
  readonly zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  readonly scoped=computed(()=>this.workspace()!==null&&this.channel()!==null);
  readonly scope=computed(()=>this.workspace()+':'+this.channel());
  readonly plans=signal<LocalPlan[]>([]);
  readonly exports=signal<ReadyExport[]>([]);
  readonly draft=signal<ReadyExport|null>(null);
  readonly loading=signal(false);
  readonly busy=signal(false);
  readonly error=signal('');
  readonly notice=signal('');
  readonly active=computed(()=>this.plans().filter(p=>p.state==='draft').sort((a,b)=>a.scheduled_at.localeCompare(b.scheduled_at)));
  readonly available=computed(()=>this.exports().filter(x=>!this.active().some(p=>p.job_id===x.job_id)));
  readonly pilot=signal<TransferCollection|null>(null);
  readonly receipts=computed(()=>new Map(this.pilot()?.plans.map(row=>[row.plan_id,row])));
  readonly scheduled=computed(()=>this.active().filter(p=>!this.receipts().has(p.id)||
    ['not_queued','pending','uploading'].includes(this.receipts().get(p.id)!.state)));
  readonly uploaded=computed(()=>this.active().filter(p=>this.receipts().get(p.id)?.state==='uploaded'));
  readonly exceptions=computed(()=>this.active().filter(p=>['cancelled','failed','interrupted','review_required'].includes(this.receipts().get(p.id)?.state??'')));
  readonly privatePlan=signal<TransferPlan|null>(null);
  readonly privateReview=signal<FrozenReview|null>(null);
  readonly privateBusy=signal(false);
  readonly privateError=signal('');
  readonly categories=[{id:'20',label:'Gaming'}] as const;
  readonly transferLabel=transferLabel;
  private readonly selected=signal<{plan:LocalPlan;scope:string}|null>(null);
  private readonly watching=computed(()=>this.pilot()?.plans.some(p=>p.state==='pending'||p.state==='uploading')??false);
  private readonly api=schedulerClient();
  private transferRead=0;
  private polling=false;
  private inspectorGeneration=0;
  private generation=0;
  title=''; description=''; when=''; footage=false; sound=false; audio:PlanInput['audio_basis']|''='';
  constructor(){
    effect(()=>{
      const scope=this.scope();
      this.reset();this.clearInspector();this.pilot.set(null);this.error.set('');this.notice.set('');this.plans.set([]);this.exports.set([]);this.busy.set(false);
      void this.load(scope);
    });
    effect(cleanup=>{
      const scope=this.scope(), watch=this.watching();
      if(!watch)return;
      const timer=setInterval(()=>{
        if(this.polling||this.busy()||this.privateBusy())return;
        this.polling=true;
        void this.refreshTransfers(scope).finally(()=>{this.polling=false;});
      },15000);
      cleanup(()=>clearInterval(timer));
    });
  }
  private valid(key:string, gen:number){ return this.scope()===key&&this.generation===gen; }
  async load(key=this.scope()){
    const gen=++this.generation, w=this.workspace(), c=this.channel();
    if(w===null||c===null){this.loading.set(false);return;}
    this.loading.set(true);this.error.set('');
    try{
      const [exports,plans]=await Promise.all([this.api.exports(w,c),this.api.plans(w,c)]);
      if(this.valid(key,gen)){this.exports.set(exports);this.plans.set(plans);void this.refreshTransfers(key);}
    }catch(error){if(this.valid(key,gen))this.error.set(this.detail(error));}
    finally{if(this.valid(key,gen))this.loading.set(false);}
  }
  private async refreshTransfers(key=this.scope()){
    const w=this.workspace(),c=this.channel(),read=++this.transferRead;
    if(w===null||c===null||this.scope()!==key)return;
    const accept=()=>this.scope()===key&&read===this.transferRead;
    try{
      const pilot=await this.api.transfers(w,c);
      if(accept())this.pilot.set(pilot);
    }catch{
      if(accept()){
        if(this.pilot())this.error.set('Private transfer status could not be refreshed. Refresh plans before making another change.');
        this.pilot.set(null);
      }
    }
  }
  canReview(plan:LocalPlan){
    return this.pilot()?.upload_authorized===true&&this.receipts().get(plan.id)?.state==='not_queued'&&
      new Date(plan.scheduled_at).valueOf()>Date.now()&&!!this.destination();
  }
  openInspector(plan:LocalPlan){
    if(!this.canReview(plan)||this.busy()||this.loading()||this.privateBusy())return;
    this.clearInspector();this.notice.set('');this.error.set('');
    this.selected.set({plan,scope:this.scope()});
    const {id,title,description,export_filename,export_bytes,export_sha256,remote_channel_id,scheduled_at}=plan;
    this.privatePlan.set({plan_id:id,title,description,export_filename,export_bytes,export_sha256,
      channel_title:this.destination()!,remote_channel_id,transfer_at_utc:scheduled_at});
  }
  dismissInspector(){if(!this.privateBusy())this.clearInspector();}
  editInspector(){if(!this.privateBusy()){++this.inspectorGeneration;this.privateReview.set(null);this.privateError.set('');}}
  private clearInspector(){
    ++this.inspectorGeneration;this.selected.set(null);this.privatePlan.set(null);
    this.privateReview.set(null);this.privateBusy.set(false);this.privateError.set('');
  }
  async preparePrivate(inputs:TransferInputs){
    const selection=this.selected(),w=this.workspace(),c=this.channel();
    if(!selection||w===null||c===null||selection.scope!==this.scope()||this.privateBusy())return;
    if(!this.canReview(selection.plan)){
      this.privateError.set('This plan cannot be reviewed now. Close this panel and recheck the connection and transfer time.');
      return;
    }
    const gen=++this.inspectorGeneration;
    const active=()=>selection===this.selected()&&selection.scope===this.scope()&&gen===this.inspectorGeneration;
    this.privateReview.set(null);this.privateBusy.set(true);this.privateError.set('');
    try{
      const review=await this.api.prepareTransfer(w,c,selection.plan.id,inputs);
      if(active()){
        if(!reviewMatches(review,selection.plan,w,c,inputs))throw new Error('The file, channel, or plan changed. Close this review and refresh plans.');
        this.privateReview.set(review);
      }
    }catch(e){if(active())this.privateError.set(this.detail(e));}
    finally{if(active())this.privateBusy.set(false);}
  }
  async queuePrivate(intent:PrivateUploadInspectorApproval){
    const selection=this.selected(),review=this.privateReview(),w=this.workspace(),c=this.channel(),gen=this.inspectorGeneration;
    if(!selection||!review||w===null||c===null||selection.scope!==this.scope()||this.privateBusy()||
      intent.review!==review||intent.private_upload_approved!==true||intent.expected_remote_channel_id!==review.remote_channel_id||
      !reviewMatches(review,selection.plan,w,c,review))return;
    if(!this.canReview(selection.plan)){
      this.privateReview.set(null);
      this.privateError.set('The transfer is no longer eligible. Close this panel and recheck the connection and transfer time.');
      return;
    }
    const active=()=>selection===this.selected()&&selection.scope===this.scope()&&gen===this.inspectorGeneration;
    this.privateBusy.set(true);this.privateError.set('');this.notice.set('');++this.transferRead;
    try{
      const receipt=await this.api.queueTransfer(w,c,selection.plan.id,review);
      if(active()){
        this.recordTransfer(receipt);
        this.notice.set('Private upload queued. Windows must be running to transfer it. No public release is scheduled.');
        this.clearInspector();
      }
    }catch{
      if(active()){
        // Never retry a mutation when its reply may have been lost.
        this.clearInspector();
        this.error.set('The queue request was not confirmed. Check the updated transfer status before trying again.');
        await this.refreshTransfers(selection.scope);
      }
    }finally{if(active())this.privateBusy.set(false);}
  }
  private recordTransfer(receipt:TransferReceipt){
    if(!this.pilot())return;
    this.pilot.update(p=>p&&({...p,plans:[receipt,...p.plans.filter(r=>r.plan_id!==receipt.plan_id)]}));
  }
  async cancelPrivate(id:number){
    const w=this.workspace(),c=this.channel(),scope=this.scope();
    if(w===null||c===null||this.receipts().get(id)?.state!=='pending'||this.busy()||this.privateBusy())return;
    this.busy.set(true);this.error.set('');this.notice.set('');++this.transferRead;
    try{
      const receipt=await this.api.cancelTransfer(w,c,id);
      if(this.scope()===scope){
        this.recordTransfer(receipt);
        this.notice.set(receipt.verify_in_youtube_studio?'Local transfer cancelled. Check YouTube Studio for a previous transfer.':'Pending private transfer cancelled.');
      }
    }catch{
      if(this.scope()===scope){
        this.error.set('Cancellation was not confirmed. Check the latest transfer status.');
        await this.refreshTransfers(scope);
      }
    }finally{if(this.scope()===scope)this.busy.set(false);}
  }
  private detail(error:unknown){ return error instanceof Error?error.message:'The local request failed.'; }
  reset(){this.draft.set(null);this.title='';this.description='';this.when='';this.footage=false;this.sound=false;this.audio='';}
  review(item:ReadyExport){ if(this.busy()||this.loading())return;this.reset();this.notice.set('');this.error.set('');this.title=item.title.slice(0,100);this.draft.set(item);}
  async save(){
    const w=this.workspace(),c=this.channel(),d=this.draft(),key=this.scope(),gen=this.generation;
    if(w===null||c===null||!d||!this.destination()||this.busy()||this.loading())return;
    const instant=scheduledUtc(this.when);
    if(!instant){this.error.set('Choose a valid future local time within one year.');return;}
    if(!this.title.trim()||!this.footage||!this.audio||(this.audio!=='silent'&&!this.sound)){
      this.error.set('Enter the title and confirm the applicable footage and audio rights.');return;
    }
    const input={job_id:d.job_id,scheduled_at:instant,title:this.title.trim(),description:this.description,video_rights_confirmed:this.footage,audio_basis:this.audio,audio_rights_confirmed:this.audio!=='silent'&&this.sound};
    this.busy.set(true);this.error.set('');this.notice.set('');
    try {
      const plan=await this.api.save(w,c,input);
      if(this.valid(key,gen)){this.plans.update(rows=>[plan,...rows.filter(row=>row.id!==plan.id)]);this.reset();this.notice.set('Local plan saved. Nothing was queued or uploaded.');void this.refreshTransfers(key);}
    }catch(error){if(this.valid(key,gen))this.error.set(this.detail(error));}
    finally{if(this.valid(key,gen))this.busy.set(false);}
  }
  async cancel(id:number){
    const w=this.workspace(),c=this.channel(),key=this.scope(),gen=this.generation;
    if(w===null||c===null||this.busy()||this.loading())return;
    this.busy.set(true);this.error.set('');this.notice.set('');
    try{
      const plan=await this.api.cancel(w,c,id);
      if(this.valid(key,gen)){this.plans.update(rows=>rows.map(row=>row.id===plan.id?plan:row));this.notice.set('Local plan cancelled. The exported file was not changed.');void this.refreshTransfers(key);}
    }catch(error){if(this.valid(key,gen))this.error.set(this.detail(error));}
    finally{if(this.valid(key,gen))this.busy.set(false);}
  }
}
