import { Component, computed, input, signal } from '@angular/core';
import type { Video } from './youtube-api';
import { formatDuration, videoThumbnail } from './youtube-library-state';

@Component({
  selector:'app-youtube-video-thumbnail',
  template:`
    <div class="frame">
      @if(src();as url){
        <img [src]="url" alt="" loading="lazy" referrerpolicy="no-referrer" (error)="failed.set(url)" />
      }@else{
        <div class="placeholder"><svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/></svg><span class="sr-only">Thumbnail unavailable</span></div>
      }
      @if(duration();as time){<span class="duration"><span class="sr-only">Duration: </span>{{time}}</span>}
    </div>
  `,
  styles:`
    :host{display:block;inline-size:100%;min-inline-size:0}
    .frame{position:relative;aspect-ratio:16/9;overflow:hidden;border-radius:7px;background:#eee9f6}
    img,.placeholder{inline-size:100%;block-size:100%;object-fit:cover}
    .placeholder{display:grid;place-items:center;color:#695591}
    .duration{position:absolute;inset:auto 4px 4px auto;border-radius:4px;background:#221b35;color:white;padding:2px 4px;font-size:10px;font-weight:700;line-height:1.2}
  `,
})
export class YouTubeVideoThumbnailComponent {
  readonly video=input.required<Video>();
  readonly failed=signal<string|null>(null);
  readonly src=computed(()=>{
    const video=this.video();
    const value=videoThumbnail(video.thumbnail_url,video.id);
    return value===this.failed()?null:value;
  });
  readonly duration=computed(()=>formatDuration(this.video().duration));
}
