import { DatePipe } from '@angular/common';
import { Component, computed, effect, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { schedulerClient, scheduledUtc, type ReadyExport, type LocalPlan, type PlanInput } from './scheduler-board-state';

@Component({
  selector:'app-scheduler-board', standalone:true, imports:[DatePipe, FormsModule, MatButtonModule, RouterLink],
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
  private readonly api=schedulerClient();
  private generation=0;
  title=''; description=''; when=''; footage=false; sound=false; audio:PlanInput['audio_basis']|''='';
  constructor(){
    effect(()=>{
      const scope=this.scope();
      this.reset();this.error.set('');this.notice.set('');this.plans.set([]);this.exports.set([]);this.busy.set(false);
      void this.load(scope);
    });
  }
  private valid(key:string, gen:number){ return this.scope()===key&&this.generation===gen; }
  async load(key=this.scope()){
    const gen=++this.generation, w=this.workspace(), c=this.channel();
    if(w===null||c===null){this.loading.set(false);return;}
    this.loading.set(true);this.error.set('');
    try{
      const [exports,plans]=await Promise.all([this.api.exports(w,c),this.api.plans(w,c)]);
      if(this.valid(key,gen)){this.exports.set(exports);this.plans.set(plans);}
    }catch(error){if(this.valid(key,gen))this.error.set(this.detail(error));}
    finally{if(this.valid(key,gen))this.loading.set(false);}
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
      if(this.valid(key,gen)){this.plans.update(rows=>[plan,...rows.filter(row=>row.id!==plan.id)]);this.reset();this.notice.set('Local plan saved. Nothing was queued or uploaded.');}
    }catch(error){if(this.valid(key,gen))this.error.set(this.detail(error));}
    finally{if(this.valid(key,gen))this.busy.set(false);}
  }
  async cancel(id:number){
    const w=this.workspace(),c=this.channel(),key=this.scope(),gen=this.generation;
    if(w===null||c===null||this.busy()||this.loading())return;
    this.busy.set(true);this.error.set('');this.notice.set('');
    try{
      const plan=await this.api.cancel(w,c,id);
      if(this.valid(key,gen)){this.plans.update(rows=>rows.map(row=>row.id===plan.id?plan:row));this.notice.set('Local plan cancelled. The exported file was not changed.');}
    }catch(error){if(this.valid(key,gen))this.error.set(this.detail(error));}
    finally{if(this.valid(key,gen))this.busy.set(false);}
  }
}
