import { DatePipe } from '@angular/common';
import { Component, computed, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDividerModule } from '@angular/material/divider';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { RouterLink } from '@angular/router';
import { OperationsIconComponent, type OperationsIcon } from './operations-icon.component';
import { metric, type LinkStatus, type Snapshot } from './youtube-api';

@Component({
  selector:'app-operations-dashboard',
  imports:[DatePipe, RouterLink, MatButtonModule, MatCardModule, MatDividerModule, MatProgressBarModule, OperationsIconComponent],
  templateUrl:'./operations-dashboard.component.html',
  styleUrl:'./operations-dashboard.component.css',
})
export class OperationsDashboardComponent {
  readonly selected = input.required<boolean>();
  readonly link = input.required<LinkStatus|null>();
  readonly data = input.required<Snapshot|null>();
  readonly busy = input.required<boolean>();
  readonly connection = input.required<string>();
  readonly sync = output<void>();
  readonly connected = computed(() => this.link()?.connected === true);
  readonly metrics = computed(() => {
    const source = this.data()?.channel;
    if(!source)return [];
    const values = [
      {label:'Subscribers', icon:'channels', tint:'purple', value:source.subscribers},
      {label:'Lifetime views', icon:'views', tint:'green', value:source.views},
      {label:'Public videos', icon:'youtube', tint:'blue', value:source.public_videos},
    ] as const satisfies ReadonlyArray<{label:string;icon:OperationsIcon;tint:string;value:unknown}>;
    return values.map(item => ({...item, value:metric(item.value)}));
  });
  readonly shortcuts = [
    {label:'Review performance',detail:'See views, watch time and subscriber changes',route:'/reports',tag:'Reports',icon:'reports'},
    {label:'Open Studio',detail:'Find references or edit local footage',route:'/studio',tag:'Studio',icon:'studio'},
    {label:'Review recent uploads',detail:'Check visibility and engagement',route:'/youtube',tag:'YouTube',icon:'youtube'},
  ] as const;
}
