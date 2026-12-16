import { Component, input } from '@angular/core';

export type OperationsIcon = 'dashboard' | 'reports' | 'studio' | 'scheduler' | 'youtube' | 'channels' | 'views' | 'menu' | 'chevron' | 'sync';

@Component({
  selector: 'app-operations-icon',
  host: {'aria-hidden': 'true'},
  styles: [':host{display:inline-flex;flex:none}svg{inline-size:1.25rem;block-size:1.25rem}'],
  template: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" focusable="false">
    @switch(name()){
      @case('dashboard'){<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>}
      @case('reports'){<path d="M3 3v18h18M8 16v-4m5 4V7m5 9v-7"/>}
      @case('studio'){<path d="M3 12h18v8H3zM3 12l-1-4 18-5 1 4zM8 6l3 4m3-6 3 4"/>}
      @case('scheduler'){<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>}
      @case('youtube'){<rect x="3" y="5" width="18" height="14" rx="4"/><path d="m10 9 5 3-5 3Z"/>}
      @case('channels'){<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m2-15a3 3 0 0 1 0 6m1 3a5 5 0 0 1 3 4v2"/>}
      @case('views'){<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/>}
      @case('menu'){<path d="M4 6h16M4 12h16M4 18h16"/>}
      @case('chevron'){<path d="m7 10 5 5 5-5"/>}
      @case('sync'){<path d="M20 7v5h-5M4 17v-5h5m-4-1a7 7 0 0 1 12-4l3 4M4 13l3 4a7 7 0 0 0 12-4"/>}
    }
  </svg>`,
})
export class OperationsIconComponent {
  readonly name = input.required<OperationsIcon>();
}
