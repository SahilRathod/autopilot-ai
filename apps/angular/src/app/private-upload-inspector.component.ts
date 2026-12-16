import { Component, ElementRef, computed, effect, input, output, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import type { TransferPlan, TransferInputs, FrozenReview } from './scheduler-board-state';

export interface PrivateUploadInspectorApproval {
  readonly review:FrozenReview;
  readonly expected_remote_channel_id:string;
  readonly private_upload_approved:true;
}

const reviewKeys=[
  'plan_id','title','description','export_filename','export_bytes','export_sha256',
  'channel_title','remote_channel_id','transfer_at_utc',
] as const satisfies readonly (keyof TransferPlan)[];

@Component({
  selector:'app-private-upload-inspector',
  standalone:true,
  imports:[MatButtonModule,MatCheckboxModule],
  templateUrl:'./private-upload-inspector.component.html',
  styleUrl:'./private-upload-inspector.component.css',
})
export class PrivateUploadInspectorComponent {
  readonly plan=input.required<TransferPlan|null>();
  readonly review=input<FrozenReview|null>(null);
  readonly categories=input.required<readonly {id:string;label:string}[]>();
  readonly busy=input(false);
  readonly error=input('');
  readonly prepare=output<TransferInputs>();
  readonly queue=output<PrivateUploadInspectorApproval>();
  readonly dismiss=output<void>();
  readonly edit=output<void>();

  private readonly modal=viewChild<ElementRef<HTMLDialogElement>>('inspector');
  private opener:HTMLElement|null=null;
  readonly audience=signal<'yes'|'no'|''>('');
  readonly category=signal('');
  readonly approvalDigest=signal<string|null>(null);
  readonly zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  private readonly planKey=computed(()=>{
    const plan=this.plan();
    return plan ? JSON.stringify(reviewKeys.map(key=>plan[key])) : '';
  });
  readonly frozen=computed(()=>{
    const plan=this.plan(),review=this.review();
    if(!plan||!review||review.visibility!=='private'||!review.video_rights_confirmed||!/^[0-9a-f]{64}$/.test(review.review_digest))return null;
    return reviewKeys.every(key=>plan[key]===review[key]) ? review : null;
  });
  readonly summary=computed(()=>this.frozen()??this.plan());
  readonly validOptions=computed(()=>this.audience()!==''&&this.categories().some(option=>option.id===this.category()));
  readonly approved=computed(()=>!!this.frozen()&&this.approvalDigest()===this.frozen()?.review_digest);
  readonly localTransfer=computed(()=>{
    const value=this.summary()?.transfer_at_utc;
    if(!value)return 'Not provided';
    const date=new Date(value);
    if(!Number.isFinite(date.getTime()))return 'Invalid transfer time';
    return new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(date)+' ('+this.zone+')';
  });

  constructor(){
    effect(()=>{
      const key=this.planKey();
      this.audience.set('');this.category.set('');this.approvalDigest.set(null);
      const dialog=this.modal()?.nativeElement;
      if(!dialog)return;
      if(key&&!dialog.open){
        this.opener=document.activeElement instanceof HTMLElement?document.activeElement:null;
        dialog.showModal();
      }else if(!key&&dialog.open)dialog.close();
    });
    effect(()=>{
      const latest=this.review();
      this.approvalDigest.set(null);
      if(latest){
        this.audience.set(latest.made_for_kids?'yes':'no');
        this.category.set(latest.category_id);
      }
    });
  }
  onCancel(event:Event){event.preventDefault();this.requestDismiss();}
  requestDismiss(){if(!this.busy())this.dismiss.emit();}
  restoreFocus(){
    const target=this.opener?.isConnected&&!this.opener.matches(':disabled')?this.opener:document.getElementById('scheduler-plans');
    target?.focus({preventScroll:true});
    this.opener=null;
  }
  setAudience(value:string){
    if(this.review()||this.busy())return;
    this.audience.set(value==='yes'||value==='no'?value:'');
    this.approvalDigest.set(null);
  }
  setCategory(value:string){
    if(this.review()||this.busy())return;
    this.category.set(this.categories().some(option=>option.id===value)?value:'');
    this.approvalDigest.set(null);
  }
  setApproved(checked:boolean){
    if(!this.busy())this.approvalDigest.set(checked?this.frozen()?.review_digest??null:null);
  }
  requestEdit(){
    if(this.busy())return;
    this.approvalDigest.set(null);
    this.edit.emit();
  }
  requestPrepare(){
    if(!this.plan()||this.review()||this.busy()||!this.validOptions())return;
    this.prepare.emit({made_for_kids:this.audience()==='yes',category_id:this.category()});
  }
  requestQueue(){
    const review=this.frozen();
    if(!review||!this.approved()||this.busy())return;
    this.queue.emit({review,expected_remote_channel_id:review.remote_channel_id,private_upload_approved:true});
  }
  bytes(value:number){return new Intl.NumberFormat().format(value)+' bytes';}
}
