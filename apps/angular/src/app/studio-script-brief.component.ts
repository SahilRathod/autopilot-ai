import { Component, effect, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { approvedBrief, type ApprovedBrief } from './studio-script-brief-state';

@Component({
  selector:'app-studio-script-brief', standalone:true, imports:[MatButtonModule],
  template:`
    <section class="studio-card mb-3" aria-labelledby="approved-script-heading" [attr.aria-busy]="loading()">
      <div class="autopilot-actions justify-between">
        <h2 id="approved-script-heading">Reviewed script</h2>
        <button type="button" matButton="outlined" (click)="close.emit()">Remove script from editor</button>
      </div>
      @if(loading()){<p role="status">Loading the reviewed script…</p>}
      @else if(brief();as draft){
        <p><strong>{{draft.title}}</strong> · Offline template, reviewed on this computer.</p>
        <p>{{draft.hook}}</p>
        <details class="mt-2">
          <summary class="autopilot-text-link">Read outline and script</summary>
          <ol class="list-decimal ps-5 my-2">@for(beat of draft.outline;track $index){<li>{{beat}}</li>}</ol>
          <p class="whitespace-pre-wrap wrap-anywhere">{{draft.script}}</p>
        </details>
        <p>Use this as an editing guide. It does not change or render your footage.</p>
      }@else if(error()){<p class="studio-field-error" role="alert">{{error()}}</p>}
    </section>
  `
})
export class StudioScriptBriefComponent {
  readonly workspace=input.required<number>();
  readonly channel=input.required<number>();
  readonly script=input.required<number>();
  readonly close=output<void>();
  readonly brief=signal<ApprovedBrief|null>(null);
  readonly loading=signal(false);
  readonly error=signal('');
  constructor(){
    effect(cleanup=>{
      const scope='/api/v1/workspaces/'+this.workspace()+'/channels/'+this.channel();
      const id=this.script();
      const life=new AbortController();
      cleanup(()=>life.abort());
      this.brief.set(null);this.error.set('');this.loading.set(true);
      const timeout=AbortSignal.any([life.signal,AbortSignal.timeout(15000)]);
      void fetch(scope+'/studio/scripts/drafts/'+id,{cache:'no-store',credentials:'same-origin',signal:timeout})
        .then(async response=>response.ok ? approvedBrief(await response.json(),id) : null)
        .then(result=>{
          if(life.signal.aborted)return;
          this.brief.set(result);
          if(!result)this.error.set('This reviewed script is not available for the selected profile.');
        })
        .catch(()=>{if(!life.signal.aborted)this.error.set('The local script could not be loaded. Reopen it from Script drafts.');})
        .finally(()=>{if(!life.signal.aborted)this.loading.set(false);});
    });
  }
}
