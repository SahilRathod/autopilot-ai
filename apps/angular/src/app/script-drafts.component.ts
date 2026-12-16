import { Component, ElementRef, Injector, OnDestroy, afterNextRender, computed, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { hasRequiredPlaceholder, readFields, sameFields, scriptsClient, type ScriptCreate, type ScriptDraft, type ScriptEdits, type ScriptFormat } from './script-drafts.component.state';

type Step='prepare'|'write'|'review';
const blank:ScriptEdits={title:'',hook:'',script:'',outlineText:''};

@Component({
  selector:'app-script-drafts',
  imports:[FormsModule,MatButtonModule,MatFormFieldModule,MatInputModule,MatProgressBarModule],
  templateUrl:'./script-drafts.component.html',
  styleUrl:'./script-drafts.component.css',
})
export class ScriptDraftsComponent implements OnDestroy {
  private readonly api=scriptsClient();
  private readonly injector=inject(Injector);
  private readonly host=inject<ElementRef<HTMLElement>>(ElementRef);
  private generation=0;
  private requested:ScriptCreate|null=null;
  readonly workspace=input.required<number>();
  readonly channel=input.required<number>();
  readonly active=input(true);
  readonly openInEditor=output<number>();
  readonly scope=computed(()=>this.workspace()+':'+this.channel());
  readonly drafts=signal<ScriptDraft[]>([]);
  readonly current=signal<ScriptDraft|null>(null);
  readonly step=signal<Step>('prepare');
  readonly loading=signal(false);
  readonly busy=signal(false);
  readonly error=signal('');
  readonly notice=signal('');
  readonly conflict=signal(false);
  readonly discardTarget=signal<ScriptDraft|'new'|null>(null);
  readonly loadedScope=signal('');
  readonly edits=signal(blank);
  readonly fields=computed(()=>readFields(this.edits()));
  readonly dirty=computed(()=>{
    const draft=this.current();
    const fields=this.fields();
    return !!draft && draft.state==='draft' && (!fields || !sameFields(draft,fields));
  });
  readonly locked=computed(()=>this.current()?.state==='ready_for_studio');
  readonly missingRequired=computed(()=>{
    const fields=this.fields();
    return !!fields&&hasRequiredPlaceholder(fields);
  });
  readonly format=signal<ScriptFormat>('short');
  readonly topic=signal('');
  readonly steps=[
    {id:'prepare',name:'Prepare',subtitle:'Title and opening hook'},
    {id:'write',name:'Write',subtitle:'Outline and script'},
    {id:'review',name:'Review',subtitle:'Check and lock your copy'},
  ] as const;

  constructor(){
    effect(()=>{
      const scope=this.scope();
      if(this.active()&&this.loadedScope()!==scope){
        this.loadedScope.set(scope);
        this.drafts.set([]);this.current.set(null);this.edits.set(blank);this.step.set('prepare');
        this.topic.set('');this.format.set('short');this.requested=null;
        this.error.set('');this.notice.set('');this.conflict.set(false);this.discardTarget.set(null);this.busy.set(false);this.loading.set(false);
        void this.load();
      }
    });
  }
  ngOnDestroy(){++this.generation;}

  edit<K extends keyof ScriptEdits>(key:K,value:ScriptEdits[K]){
    if(this.locked()||this.busy())return;
    this.edits.update(edits=>({...edits,[key]:value}));
    this.notice.set('');
  }
  go(step:Step){
    if(!this.current()||this.busy())return;
    this.step.set(step);
    this.focusStage();
  }
  askOpen(draft:ScriptDraft|'new'){
    if(this.busy()||this.loading()||this.current()?.id===(draft==='new'?-1:draft.id))return;
    if(this.dirty()){this.discardTarget.set(draft);return;}
    this.open(draft);
  }
  discard(){
    const target=this.discardTarget();
    if(target)this.open(target);
  }
  private open(draft:ScriptDraft|'new'){
    this.discardTarget.set(null);
    this.conflict.set(false);this.error.set('');this.notice.set('');
    if(draft==='new'){
      this.current.set(null);this.edits.set(blank);this.topic.set('');this.format.set('short');this.requested=null;
      this.step.set('prepare');
    }else this.accept(draft,draft.state==='ready_for_studio'?'review':'prepare');
    this.focusStage();
  }
  private focusStage(){
    afterNextRender(()=>this.host.nativeElement.querySelector<HTMLElement>('[data-script-stage]')?.focus(),{injector:this.injector});
  }
  private valid(scope:string,generation:number){return this.scope()===scope&&generation===this.generation;}
  private detail(error:unknown){return error instanceof Error?error.message:'The local request failed.';}
  private report(error:unknown){
    this.error.set(this.detail(error));
    this.conflict.set(error instanceof Error&&'status' in error&&error.status===409&&this.current()!==null);
  }
  private accept(draft:ScriptDraft,stage=this.step()){
    this.current.set(draft);
    this.edits.set({title:draft.title,hook:draft.hook,script:draft.script,outlineText:draft.outline.join('\n')});
    this.drafts.update(rows=>[draft,...rows.filter(row=>row.id!==draft.id)].slice(0,20));
    this.conflict.set(false);this.discardTarget.set(null);
    this.step.set(draft.state==='ready_for_studio'?'review':stage);
  }
  async load(){
    if(this.loading()||this.busy())return;
    const scope=this.scope(),generation=++this.generation,w=this.workspace(),c=this.channel();
    this.loading.set(true);this.error.set('');
    try{
      const rows=await this.api.list(w,c);
      if(this.valid(scope,generation))this.drafts.set(rows);
    }catch(error){if(this.valid(scope,generation))this.report(error);}
    finally{if(this.valid(scope,generation))this.loading.set(false);}
  }
  async create(){
    const topic=this.topic().trim(),format=this.format();
    if(topic.length<3||topic.length>180||this.current()||this.busy()||this.loading())return;
    const prior=this.requested;
    const payload=prior?.topic===topic&&prior.format===format ? prior : {topic,format,request_id:crypto.randomUUID()};
    this.requested=payload;
    const scope=this.scope(),generation=this.generation,w=this.workspace(),c=this.channel();
    this.busy.set(true);this.error.set('');this.notice.set('');
    try{
      const draft=await this.api.create(w,c,payload);
      if(this.valid(scope,generation)){
        this.requested=null;this.accept(draft,'prepare');this.notice.set('Offline template created and saved. Replace its required placeholders.');
        this.focusStage();
      }
    }catch(error){if(this.valid(scope,generation))this.report(error);}
    finally{if(this.valid(scope,generation))this.busy.set(false);}
  }
  async save(){
    const draft=this.current(),fields=this.fields();
    if(!draft||!fields||!this.dirty()||this.locked()||this.busy()||this.conflict())return;
    const scope=this.scope(),generation=this.generation,w=this.workspace(),c=this.channel();
    this.busy.set(true);this.error.set('');this.notice.set('');
    try{
      const saved=await this.api.save(w,c,draft.id,draft.revision,fields);
      if(this.valid(scope,generation)){this.accept(saved);this.notice.set('Draft saved on this computer.');}
    }catch(error){if(this.valid(scope,generation))this.report(error);}
    finally{if(this.valid(scope,generation))this.busy.set(false);}
  }
  async review(){
    const draft=this.current();
    if(!draft||this.step()!=='review'||this.dirty()||!this.fields()||this.missingRequired()||this.locked()||this.busy()||this.conflict())return;
    const scope=this.scope(),generation=this.generation,w=this.workspace(),c=this.channel();
    this.busy.set(true);this.error.set('');this.notice.set('');
    try{
      const saved=await this.api.approve(w,c,draft.id,draft.revision);
      if(this.valid(scope,generation)){
        this.accept(saved,'review');this.notice.set('Reviewed script locked. Nothing was rendered or uploaded.');
        this.focusStage();
      }
    }catch(error){if(this.valid(scope,generation))this.report(error);}
    finally{if(this.valid(scope,generation))this.busy.set(false);}
  }
  async reloadDraft(){
    const draft=this.current();
    if(!draft||!this.conflict()||this.busy())return;
    const scope=this.scope(),generation=this.generation,w=this.workspace(),c=this.channel();
    this.busy.set(true);this.error.set('');
    try{
      const latest=await this.api.get(w,c,draft.id);
      if(this.valid(scope,generation)){this.accept(latest);this.notice.set('Latest saved copy loaded.');this.focusStage();}
    }catch(error){if(this.valid(scope,generation))this.error.set(this.detail(error));}
    finally{if(this.valid(scope,generation))this.busy.set(false);}
  }
  openLocal(){
    const draft=this.current();
    if(draft?.state==='ready_for_studio'&&!this.busy())this.openInEditor.emit(draft.id);
  }
}
