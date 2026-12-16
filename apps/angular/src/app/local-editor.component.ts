import { Component, computed, input, OnDestroy, OnInit, signal, viewChild, ElementRef, effect } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { mediaBase, mediaTime, trimLength } from './local-editor-state';

interface Asset {
  id: number;
  filename: string;
  duration_seconds: number;
  width: number;
  height: number;
}
interface RenderTask {
  job_id: number;
  state: string;
  error?: string | null;
}

@Component({
  selector: 'app-local-editor',
  imports: [FormsModule, MatButtonModule],
  templateUrl: './local-editor.component.html',
  styleUrl: './local-editor.component.css',
})
export class LocalEditorComponent implements OnInit, OnDestroy {
  readonly workspace = input.required<number>();
  readonly channel = input.required<number>();
  readonly active = input(true);
  readonly base = computed(() => mediaBase(this.workspace(), this.channel()));
  readonly assets = signal<Asset[]>([]);
  readonly asset = signal<Asset | null>(null);
  readonly duration = computed(() => this.asset()?.duration_seconds ?? 0);
  readonly sourceVideo = viewChild<ElementRef<HTMLVideoElement>>('sourceVideo');
  readonly filenameInput = viewChild<ElementRef<HTMLInputElement>>('filenameInput');
  readonly ready = signal(false);
  readonly filenameError = signal('');
  readonly sourceError = signal('');
  readonly mediaListError = signal('');
  readonly checkingExports = signal(true);
  readonly savedVideoError = signal<number|null>(null);
  readonly inPoint = signal(0);
  readonly outPoint = signal(0);
  readonly playhead = signal(0);
  readonly seconds = computed(() => trimLength(this.inPoint(), this.outPoint(), this.duration()));
  readonly rangeError = computed(() => {
    if (!this.ready() || this.seconds() !== null) return '';
    const start = this.inPoint(), end = this.outPoint();
    if (!Number.isFinite(start) || !Number.isFinite(end)) return 'Enter both points in seconds.';
    if (start < 0) return 'The in point must be 0 or later.';
    if (end > this.duration()) return 'The out point must be within the source duration.';
    if (end <= start) return 'Move the out point after the in point.';
    return end - start < 0.1 ? 'Select at least 0.1 seconds.' : 'Select no more than 120 seconds.';
  });
  readonly rightsConfirmed = signal(false);
  readonly busy = signal<'import'|'export'|'retry'|null>(null);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly notice = signal('');
  readonly exportsError = signal('');
  readonly tasks = signal<RenderTask[]>([]);
  readonly openJob = signal<number|null>(null);
  readonly canExport = computed(() => this.ready() && this.seconds() !== null && this.rightsConfirmed() && !this.busy());
  readonly tickFractions = [0, .25, .5, .75, 1];
  readonly time = mediaTime;
  filename = '';
  format: 'short'|'long' = 'short';
  private stopPreview: number|null = null;
  private readonly life = new AbortController();
  private pollTimer = 0;
  private polling = false;
  private taskChanges = 0;

  constructor() {
    effect(() => { if (!this.active()) this.sourceVideo()?.nativeElement.pause(); });
  }

  ngOnInit() {
    void this.loadMedia();
    void this.loadTasks();
  }

  ngOnDestroy() {
    this.life.abort();
    window.clearTimeout(this.pollTimer);
  }

  async loadMedia() {
    this.loading.set(true);
    this.mediaListError.set('');
    try { this.assets.set(await this.request<Asset[]>('/assets')); }
    catch (error) {
      if (!this.life.signal.aborted) this.mediaListError.set(this.errorMessage(error));
    } finally {
      if (!this.life.signal.aborted) this.loading.set(false);
    }
  }

  changeFilename(value: string) {
    this.filename = value;
    this.filenameError.set('');
  }

  async importMedia() {
    if (this.busy()) return;
    const filename = this.filename.trim();
    if (!/^[^/\\:\x00-\x1f]+\.(mp4|webm)$/i.test(filename)) {
      this.filenameError.set('Enter an MP4 or WebM filename, not a folder path.');
      this.filenameInput()?.nativeElement.focus();
      return;
    }
    this.busy.set('import');
    this.error.set('');
    this.filenameError.set('');
    this.notice.set('');
    try {
      const asset = await this.request<Asset>('/import', { filename });
      this.assets.update(list => [asset, ...list.filter(item => item.id !== asset.id)]);
      this.select(asset);
      this.filename = '';
      this.notice.set('Footage imported.');
    } catch (error) {
      if (!this.life.signal.aborted) this.filenameError.set(this.errorMessage(error));
    } finally {
      if (!this.life.signal.aborted) this.busy.set(null);
    }
  }

  select(asset: Asset) {
    if (asset.id === this.asset()?.id) return;
    this.ready.set(false);
    this.sourceError.set('');
    this.stopPreview = null;
    this.error.set('');
    this.notice.set('');
    this.inPoint.set(0);
    this.outPoint.set(Math.min(asset.duration_seconds, 10));
    this.playhead.set(0);
    this.rightsConfirmed.set(false);
    this.asset.set(asset);
  }

  loaded(video: HTMLVideoElement) {
    if (video.videoWidth > 0 && Number.isFinite(video.duration) && video.duration > 0) this.ready.set(true);
    else this.failed();
  }

  failed() {
    this.ready.set(false);
    this.sourceError.set('This source could not be previewed. Confirm the file still exists or try another browser-compatible MP4 or WebM.');
  }

  tick(video: HTMLVideoElement) {
    if (this.stopPreview !== null && (video.currentTime >= this.stopPreview || video.ended)) {
      const end = this.stopPreview;
      this.stopPreview = null;
      video.pause();
      video.currentTime = end;
    }
    this.playhead.set(video.currentTime);
  }

  seek(seconds: number) {
    const video = this.sourceVideo()?.nativeElement;
    if (!video || !this.ready() || !Number.isFinite(seconds)) return;
    this.stopPreview = null;
    video.pause();
    video.currentTime = Math.min(this.duration(), Math.max(0, seconds));
    this.tick(video);
  }

  mark(point: 'in'|'out') {
    const value = Math.min(this.duration(), Math.round(this.playhead() * 1000) / 1000);
    if (point === 'in') this.inPoint.set(value); else this.outPoint.set(value);
  }

  async preview() {
    const video = this.sourceVideo()?.nativeElement;
    if (!video || !this.ready() || this.seconds() === null) return;
    this.sourceError.set('');
    this.seek(this.inPoint());
    this.stopPreview = this.outPoint();
    try { await video.play(); }
    catch { this.stopPreview = null; this.sourceError.set('The browser could not play this range. Try the source player.'); }
  }

  async export() {
    const asset = this.asset();
    if (!asset || !this.canExport()) return;
    this.busy.set('export');
    this.error.set('');
    this.notice.set('');
    const format = this.format;
    try {
      const path = '/assets/' + asset.id + '/manual-trims';
      const trim = await this.request<{ id: number }>(path, {
        start_seconds: this.inPoint(), end_seconds: this.outPoint(), footage_confirmed: true,
      });
      const task = await this.request<RenderTask>(path + '/' + trim.id + '/export', { format });
      this.taskChanges++;
      this.exportsError.set('');
      this.tasks.update(list => [task, ...list.filter(item => item.job_id !== task.job_id)]);
      this.notice.set('Export #' + task.job_id + ' submitted. No upload.');
      this.schedulePoll();
    } catch (error) { this.report(error); }
    finally { if (!this.life.signal.aborted) this.busy.set(null); }
  }

  async retry(task: RenderTask) {
    if (this.busy() || !['failed', 'interrupted'].includes(task.state)) return;
    this.busy.set('retry');
    this.error.set('');
    this.notice.set('');
    try {
      const next = await this.request<RenderTask>('/render-tasks/' + task.job_id + '/retry', {});
      this.taskChanges++;
      this.exportsError.set('');
      this.tasks.update(list => list.map(row => row.job_id === next.job_id ? next : row));
      this.notice.set('Retry requested for export #' + next.job_id + '.');
      this.schedulePoll();
    } catch (error) { this.report(error); }
    finally { if (!this.life.signal.aborted) this.busy.set(null); }
  }

  async loadTasks() {
    if (this.polling) return;
    this.polling = true;
    if (!this.tasks().length) this.checkingExports.set(true);
    window.clearTimeout(this.pollTimer);
    // Do not overwrite a task submitted or retried while this request was in flight.
    const revision = this.taskChanges;
    try {
      const current = await this.request<RenderTask[]>('/render-tasks');
      if (revision !== this.taskChanges) return;
      this.tasks.set(current);
      this.exportsError.set('');
    } catch {
      if (!this.life.signal.aborted && revision === this.taskChanges) {
        this.exportsError.set('Could not refresh exports. Try Refresh status.');
      }
    } finally {
      this.polling = false;
      if (!this.life.signal.aborted) this.checkingExports.set(false);
      this.schedulePoll();
    }
  }

  toggleExportPreview(job: number) {
    this.savedVideoError.set(null);
    this.openJob.set(this.openJob() === job ? null : job);
  }

  exportUrl(job: number): string { return this.base() + '/exports/' + job + '/preview'; }

  private schedulePoll() {
    window.clearTimeout(this.pollTimer);
    if (!this.life.signal.aborted && !this.exportsError()
        && this.tasks().some(task => task.state === 'pending' || task.state === 'running')) {
      this.pollTimer = window.setTimeout(() => void this.loadTasks(), 1500);
    }
  }

  private report(error: unknown) {
    if (!this.life.signal.aborted) this.error.set(this.errorMessage(error));
  }

  private errorMessage(error: unknown) {
    return error instanceof Error ? error.message : 'Local editor request failed.';
  }

  private async request<T>(path: string, body?: object): Promise<T> {
    const response = await fetch(this.base() + path, {
      signal: AbortSignal.any([this.life.signal, AbortSignal.timeout(body ? 120_000 : 35_000)]),
      ...(body ? {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {}),
    });
    if (!response.ok) {
      const detail = (await response.json().catch(() => ({})))?.detail;
      throw new Error(typeof detail === 'string' ? detail : 'Local editor request failed (' + response.status + ').');
    }
    return response.json() as Promise<T>;
  }
}
