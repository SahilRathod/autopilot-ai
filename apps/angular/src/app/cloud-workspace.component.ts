import { CdkAccordionItem } from '@angular/cdk/accordion';
import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, ElementRef, Injector, afterNextRender, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { DemoTrimmerComponent } from './demo-trimmer.component';
import { rightsPreflight, schedulePreflight, type DemoDraft, type RightsEntry } from './demo-workflow';

type Draft = DemoDraft & { id: string; format: 'Short' | 'Long-form'; script: string; reference: string; planned: string | null };
const key = 'autopilot-cloud-drafts-v1';
const blankRights = (): RightsEntry => ({basis:'',source:'',evidence:'',attribution:''});
const newDraft = (): Draft => ({id:crypto.randomUUID(),title:'',format:'Short',script:'',reference:'',footage:blankRights(),audio:blankRights(),scheduleAt:'',planned:null});
const textFields = (row: Record<string, unknown>, fields: string[]) => fields.every(field => typeof row[field] === 'string');
function restore(): Draft[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(rows)) return [];
    return rows.filter(d => d && textFields(d,['id','title','scheduleAt','script','reference'])
      && ['Short','Long-form'].includes(d.format)
      && (d.planned === null || (typeof d.planned === 'string' && Number.isFinite(Date.parse(d.planned))))
      && d.footage && d.audio
      && [d.footage,d.audio].every(r => textFields(r,['basis','source','evidence','attribution']))).slice(0,100);
  } catch { return []; }
}

@Component({
  selector:'app-cloud-workspace', standalone:true,
  imports:[RouterLink,FormsModule,DatePipe,DecimalPipe,DemoTrimmerComponent,CdkAccordionItem],
  templateUrl:'./cloud-workspace.component.html',
  styles:[`
    .studio-demo-notice{padding:12px 14px;margin-block:0 16px;border:1px solid var(--studio-line);border-radius:8px;background:var(--studio-paper);color:var(--studio-muted)}
    .studio-demo-notice strong{color:var(--studio-ink)}
    :host p.cloud-field-error{margin:4px 0 10px;color:var(--studio-error,#8e2434);font-size:13px}
    [aria-invalid="true"]{border-color:var(--studio-error,#8e2434)}
  `]
})
export class CloudWorkspaceComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  view = input.required<string>();
  private fieldFor(error: string): string | null {
    if (error === 'Enter a working draft title.') return 'title';
    if (error.startsWith('Enter a valid scheduled') || error.startsWith('The scheduled time')) return 'schedule';
    const match = /^(Footage|Audio): (.+)$/.exec(error);
    if (!match) return null;
    const field = match[2].startsWith('enter the source') ? 'source' : match[2].startsWith('record the license') ? 'evidence' : 'basis';
    return match[1].toLowerCase() + '-' + field;
  }
  fieldError(field: string): string | undefined {
    return this.errors().find(error => this.fieldFor(error) === field);
  }
  private showErrors(errors: string[]): void {
    this.errors.set(errors);
    if (!errors.length) return;
    afterNextRender(() => {
      if (this.errors() !== errors) return;
      const host = this.host.nativeElement;
      (host.querySelector<HTMLElement>('[aria-invalid="true"]') ??
        host.querySelector<HTMLElement>('.cloud-outcome[role="alert"]'))?.focus();
    }, {injector:this.injector});
  }
  drafts = signal<Draft[]>(restore());
  active = signal<Draft>(newDraft());
  note = signal('');
  errors = signal<string[]>([]);
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  path = signal<'manual'|'script'|'reference'>('manual');
  topic = '';
  filter = signal<'All' | 'Short' | 'Long-form'>('All');
  videos = [
    {title:'Last-lap comeback',format:'Short', views:2840, minutes:702},
    {title:'Rally build on a budget',format:'Long-form',views:640,minutes:3800},
    {title:'One corner, three racing lines',format:'Short',views:1640,minutes:451},
    {title:'Wet-weather race breakdown',format:'Long-form',views:320,minutes:1471}
  ];
  filtered = computed(()=>this.videos.filter(v=>this.filter()==='All'||v.format===this.filter()));
  totals = computed(()=>this.filtered().reduce((a,v)=>({views:a.views+v.views,minutes:a.minutes+v.minutes}),{views:0,minutes:0}));
  columns = [{id:'draft',label:'Drafts'},{id:'review',label:'Ready to plan'},{id:'planned',label:'Planned locally'}] as const;
  board = computed(()=>{
    const result:{draft:Draft[];review:Draft[];planned:Draft[]}={draft:[],review:[],planned:[]};
    for (const d of this.drafts()) result[d.planned?'planned':rightsPreflight(d).ready?'review':'draft'].push(d);
    result.planned.sort((a,b)=>(a.planned??'').localeCompare(b.planned??''));
    return result;
  });

  update(patch: Partial<Draft>) { this.active.update(d=>({...d,...patch}));this.errors.set([]);this.note.set(''); }
  editRights(asset:'footage'|'audio', patch:Partial<RightsEntry>) {
    this.update({[asset]:patch.basis==='none'?{...blankRights(),basis:'none'}:{...this.active()[asset],...patch}});
  }
  open(d:Draft) {this.active.set(structuredClone(d));this.note.set('');this.errors.set([]);}
  reset() {this.open(newDraft());}
  private persist(d:Draft,message:string) {
    const rows=this.drafts(), existing=rows.find(x=>x.id===d.id);
    if(!existing && rows.length>=100){this.showErrors(['This browser has reached the 100-draft preview limit.']);return;}
    const next=existing?rows.map(x=>x.id===d.id?d:x):[d,...rows];
    try { localStorage.setItem(key,JSON.stringify(next)); }
    catch { this.showErrors(['Could not save in this browser. Keep this tab open and check storage settings.']);return; }
    this.drafts.set(next);this.active.set(d);this.note.set(message);this.errors.set([]);
  }
  save() {
    const d=this.active();
    if(!d.title.trim()){this.showErrors(['Enter a working draft title.']);return;}
    this.persist({...d, title:d.title.trim(),planned:null},d.planned?'Draft saved. Plan removed so your edits can be reviewed.':'Draft saved in this browser.');
  }
  check() {
    const result=rightsPreflight(this.active());this.showErrors(result.errors);
    this.note.set(result.ready?'Rights details complete. This is not copyright clearance.':'');
  }
  plan() {
    const result=schedulePreflight(this.active());this.showErrors(result.errors);this.note.set('');
    if(result.ready&&result.scheduleIso)this.persist({...this.active(),planned:result.scheduleIso}, 'Plan saved. Nothing will upload to YouTube.');
  }
  unschedule(d:Draft){this.persist({...d,planned:null,scheduleAt:''},'Plan removed. The draft is still saved.');}
  makeOutline(){
    const t=this.topic.trim();if(!t)return;
    const short=this.active().format==='Short';
    this.update({title:this.active().title||t,script:short
      ? 'HOOK (0–3s): Show the payoff from '+t+' first.\nSETUP (3–8s): Explain the stakes in one Hinglish line.\nPAYOFF (8–25s): Show the decisive moment, then explain what you changed.\nCLOSE: Ask viewers what they would try.'
      : 'OPEN: Show the best moment from '+t+'.\nSETUP: Explain the goal, constraints and your starting point.\nATTEMPTS: Compare two approaches using your own footage.\nPAYOFF: Show what worked and give viewers one takeaway.'});
  }
  referenceUrl(raw:string):string|null {
    try{
      const u=new URL(raw.trim());
      if(u.protocol!=='https:'||u.username||u.password||u.port)return null;
      const host=u.hostname, parts=u.pathname.split('/').filter(Boolean);
      const id=host==='youtu.be'&&parts.length===1?parts[0]:
        ['youtube.com','www.youtube.com','m.youtube.com'].includes(host)
        ? (u.pathname==='/watch'?u.searchParams.get('v'):parts[0]==='shorts'&&parts.length===2?parts[1]:null):null;
      return id&&/^[\w-]{11}$/.test(id)?'https://www.youtube.com/watch?v='+id:null;
    }catch{return null;}
  }
}
