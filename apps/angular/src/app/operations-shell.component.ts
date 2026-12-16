import { BreakpointObserver } from '@angular/cdk/layout';
import { Component, DestroyRef, ElementRef, TemplateRef, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatListModule } from '@angular/material/list';
import { MatSidenavModule } from '@angular/material/sidenav';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { filter, map } from 'rxjs';
import { OperationsIconComponent, type OperationsIcon } from './operations-icon.component';
import type { Profile } from './youtube-api';

const navigation = [
  { heading: 'Overview', items: [{name:'Dashboard',route:'dashboard'}, {name:'Reports',route:'reports'}] },
  { heading: 'Production', items: [{name:'Studio',route:'studio'}, {name:'Scheduler',route:'scheduler'}] },
  { heading: 'Channel', items: [{name:'YouTube',route:'youtube'}, {name:'Channels',route:'channels'}] },
] as const satisfies ReadonlyArray<{heading:string;items:ReadonlyArray<{name:string;route:OperationsIcon}>}>;

@Component({
  selector: 'app-operations-shell',
  imports: [FormsModule, RouterLink, RouterLinkActive, MatButtonModule, MatDialogModule, MatDividerModule,
    MatFormFieldModule, MatInputModule, MatListModule, MatSidenavModule, OperationsIconComponent],
  templateUrl:'./operations-shell.component.html',
  styleUrl:'./operations-shell.component.css',
})
export class OperationsShellComponent {
  private readonly dialog = inject(MatDialog);
  private readonly destroy = inject(DestroyRef);
  private readonly menuButton = viewChild('menuButton', {read: ElementRef<HTMLButtonElement>});
  readonly cloud = input.required<boolean>();
  readonly view = input.required<string>();
  readonly workspaces = input.required<Profile[]>();
  readonly profiles = input.required<Profile[]>();
  readonly workspace = input.required<number|null>();
  readonly profile = input.required<number|null>();
  readonly connection = input.required<string>();
  readonly hasConnection = input.required<boolean>();
  readonly workspaceChanged = output<number>();
  readonly profileChanged = output<number>();
  readonly navigation = navigation;
  readonly narrow = toSignal(inject(BreakpointObserver).observe('(max-width: 830px)').pipe(map(value => value.matches)),
    {initialValue: false});
  readonly mobileOpen = signal(false);
  readonly workspaceName = computed(() => this.workspaces().find(item => item.id === this.workspace())?.name ?? 'Workspace');
  readonly profileName = computed(() => this.profiles().find(item => item.id === this.profile())?.name ?? 'No channel selected');
  readonly pageName = computed(() => navigation.flatMap(group => [...group.items]).find(item => item.route === this.view())?.name ?? 'Dashboard');

  constructor(){
    inject(Router).events.pipe(filter(event => event instanceof NavigationEnd),takeUntilDestroyed(this.destroy))
      .subscribe(() => this.mobileOpen.set(false));
  }

  drawerChanged(open:boolean){
    if(!this.narrow())return;
    this.mobileOpen.set(open);
    if(!open)this.menuButton()?.nativeElement.focus({preventScroll:true});
  }

  showContext(template:TemplateRef<unknown>){
    this.dialog.open(template, { panelClass:"ops-context-dialog", ariaLabel:'Change workspace and channel', width:'440px', maxWidth:'calc(100vw - 24px)',
      autoFocus:'first-tabbable', restoreFocus:true });
  }

  skipToContent(event:Event, content:HTMLElement){
    event.preventDefault();
    content.focus();
  }
}
