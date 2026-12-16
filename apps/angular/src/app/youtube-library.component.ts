import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { BreakpointObserver } from '@angular/cdk/layout';
import { Component, ElementRef, OnDestroy, TemplateRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatTableModule } from '@angular/material/table';
import { map } from 'rxjs';
import { metric, type Snapshot, type Video } from './youtube-api';
import { defaultFilters, filterUploads, formatDuration, videoHref, type UploadFilters } from './youtube-library-state';
import { YouTubeVideoThumbnailComponent } from './youtube-video-thumbnail.component';

@Component({
  selector:'app-youtube-library',
  imports:[DatePipe,NgTemplateOutlet,FormsModule,MatButtonModule,MatDialogModule,MatFormFieldModule,MatInputModule,MatTableModule,YouTubeVideoThumbnailComponent],
  templateUrl:'./youtube-library.component.html',
  styleUrl:'./youtube-library.component.css',
})
export class YouTubeLibraryComponent implements OnDestroy {
  private readonly dialog=inject(MatDialog);
  private readonly host=inject<ElementRef<HTMLElement>>(ElementRef);
  private detailRef:MatDialogRef<unknown>|null=null;
  private readonly dialogTemplate=viewChild.required<TemplateRef<unknown>>('videoDialog');
  readonly data=input.required<Snapshot|null>();
  readonly busy=input.required<boolean>();
  readonly connected=input.required<boolean>();
  readonly narrow=toSignal(inject(BreakpointObserver).observe('(max-width: 1130px)').pipe(map(result=>result.matches)),{initialValue:false});
  readonly filters=signal(defaultFilters);
  readonly picks=signal<string|null|undefined>(undefined);
  readonly columns= ['video','published','privacy','views','likes','comments','details'];
  readonly rows=computed(()=>{
    const snapshot=this.data();
    return snapshot ? filterUploads(snapshot.videos,this.filters(),snapshot.fetched_at) : [];
  });
  readonly selectedId=computed(()=>{
    const pick=this.picks();
    if(pick!==undefined)return pick;
    const snapshot=this.data();
    return snapshot ? filterUploads(snapshot.videos,defaultFilters,snapshot.fetched_at)[0]?.id??null : null;
  });
  readonly activeVideo=computed(()=>this.rows().find(video=>video.id===this.selectedId())??null);
  readonly showInspector=computed(()=>!this.narrow() && !!this.data()?.videos.length && this.picks()!==null);
  readonly hiddenByFilters=computed(()=>{
    const selected=this.selectedId();
    return !!selected && !this.activeVideo() && this.data()?.videos.some(video=>video.id===selected)===true;
  });
  readonly number=metric;
  readonly duration=formatDuration;
  readonly href=videoHref;

  constructor(){
    effect(()=>{
      if(!this.narrow() || !this.activeVideo())this.detailRef?.close();
    });
  }
  ngOnDestroy(){this.detailRef?.close();}

  filter(key:keyof UploadFilters,value:string){this.filters.update(filters=>({...filters,[key]:value}));}
  reset(){this.filters.set(defaultFilters);}
  dismiss(){
    const id=this.activeVideo()?.id;
    const rowButton=Array.from(this.host.nativeElement.querySelectorAll<HTMLButtonElement>('button[data-video-details-id]'))
      .find(button=>button.dataset['videoDetailsId']===id);
    this.picks.set(null);
    (rowButton??this.host.nativeElement.querySelector<HTMLElement>('#recent-uploads'))?.focus();
  }

  select(video:Video){
    this.picks.set(video.id);
    if(!this.narrow())return;
    this.detailRef=this.dialog.open(this.dialogTemplate(),{
      panelClass:'youtube-video-dialog',ariaLabel:'Video details: '+video.title,
      width:'560px',maxWidth:'calc(100vw - 24px)',maxHeight:'calc(100dvh - 24px)',
      restoreFocus:true,autoFocus:'first-heading',
    });
    this.detailRef.afterClosed().subscribe(()=>{this.detailRef=null;});
  }

  label(value:string|null|undefined){
    return value ? value.charAt(0).toUpperCase()+value.slice(1) : 'Not provided';
  }
}
