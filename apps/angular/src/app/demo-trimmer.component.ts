import { Component, OnDestroy, computed, signal } from '@angular/core';

type CaptureVideo = HTMLVideoElement & {
  captureStream?: () => MediaStream;
  mozCaptureStream?: () => MediaStream;
};

const MAX_CLIP_SECONDS = 60;

@Component({
  selector: 'app-demo-trimmer',
  standalone: true,
  template: `
    <section class="studio-card">
      <h2>Trim your own video</h2>
      <p>Choose a local MP4 or WebM. Nothing is uploaded. Keep this tab visible during export. Browser recording cuts approximately at your selected times.</p>
      <label>Local video <input type="file" accept=".mp4,.webm,video/mp4,video/webm" (change)="open($event)" [disabled]="busy()" /></label>
      <button type="button" class="studio-button studio-button-quiet" (click)="sample()" [disabled]="busy()">Try a sample clip</button>
      <video #video [hidden]="!source()" [attr.src]="source()" [controls]="!busy()" preload="metadata" playsinline
        (loadedmetadata)="loaded(video)" (timeupdate)="tick(video)" (ended)="tick(video)" (error)="failed()"
        aria-label="Local video preview"></video>
      @if (duration()) {
        <div class="bounds">
          <label>Start (seconds) <input #startInput type="number" min="0" [max]="duration()" step="any" [value]="start()" [disabled]="busy()"
            (input)="setBound('start', startInput.valueAsNumber)" /></label>
          <label>End (seconds) <input #endInput type="number" min="0" [max]="duration()" step="any" [value]="end()" [disabled]="busy()"
            (input)="setBound('end', endInput.valueAsNumber)" /></label>
        </div>
        <p>Choose an end after the start. Exports are limited to 60 seconds.</p>
        <div class="autopilot-actions">
          <button type="button" class="studio-button studio-button-quiet" [disabled]="!valid() || busy()" (click)="preview(video)">Preview range</button>
          @if (supported(video)) {
            <button type="button" class="studio-button" [disabled]="!valid() || busy()" (click)="record(video)">Export local clip</button>
          } @else {
            <p>This browser does not support local video export. You can still preview your range.</p>
          }
          @if (busy()) {
            <button type="button" class="studio-button studio-button-quiet" (click)="cancel(video)">Cancel export</button>
          }
          @if (download(); as result) {
            <a class="studio-button studio-button-quiet" [href]="result.url" [download]="result.name">Download {{ result.name }}</a>
          }
        </div>
      }
      <p role="status">{{ status() }}</p>
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    video { width: 100%; max-height: 340px; background: #080b11; border-radius: 12px; margin-block: 12px; }
    video[hidden] { display: none; }
    section > button { margin-block: .65rem; }
    label { display: grid; gap: .4rem; color: inherit; }
    input { min-width: 0; max-width: 100%; font: inherit; color: inherit; }
    input[type=number] { background: transparent; border: 1px solid #6d7789; padding: .45rem; border-radius: .4rem; }
    .bounds { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .6rem; }
  `],
})
export class DemoTrimmerComponent implements OnDestroy {
  readonly source = signal<string | null>(null);
  readonly start = signal(0);
  readonly end = signal(0);
  readonly duration = signal(0);
  readonly busy = signal(false);
  readonly status = signal('');
  readonly download = signal<{ url: string; name: string } | null>(null);
  readonly valid = computed(() => {
    const start = this.start(), end = this.end();
    return Number.isFinite(start) && Number.isFinite(end) && start >= 0 &&
      end <= this.duration() && end > start && end - start <= MAX_CLIP_SECONDS;
  });

  private recording: MediaRecorder | null = null;
  private recordingVideo: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private previewEnd: number | null = null;
  private job = 0;
  private monitor = 0;
  private deadline = 0;
  private cancelWait?: () => void;

  open(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.previewEnd = null;
    this.clearDownload();
    this.releaseSource();
    this.duration.set(0);
    if (!file.size || !(/\.(mp4|webm)$/i.test(file.name) || /^video\/(mp4|webm)$/i.test(file.type))) {
      this.status.set('Choose a non-empty MP4 or WebM video.');
      return;
    }
    this.source.set(URL.createObjectURL(file));
    this.status.set('Reading local video…');
  }

  sample() {
    this.previewEnd = null;
    this.clearDownload();
    this.releaseSource();
    this.duration.set(0);
    this.source.set('studio-sample.webm');
    this.status.set('Loading generated practice clip…');
  }

  loaded(video: HTMLVideoElement) {
    if (!this.source()) return;
    if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth) {
      this.failed();
      return;
    }
    this.duration.set(video.duration);
    this.start.set(0);
    this.end.set(Math.min(10, video.duration));
    this.status.set(this.source()?.startsWith('blob:') ? 'Video ready. Set the start and end to choose a range.' : 'Generated practice clip. Set the start and end to choose a range.');
  }

  failed() {
    if (!this.source()) return;
    if (this.busy() && this.recordingVideo) this.cancel(this.recordingVideo);
    this.duration.set(0);
    this.status.set('This video could not be decoded. Try an MP4 or WebM encoded for your browser.');
  }

  setBound(bound: 'start' | 'end', value: number) {
    if (bound === 'start') this.start.set(value);
    else this.end.set(value);
    this.clearDownload();
  }

  supported(video: CaptureVideo) {
    return typeof MediaRecorder !== 'undefined' && !!(video.captureStream || video.mozCaptureStream) && !!this.recordingType();
  }

  async preview(video: HTMLVideoElement) {
    if (!this.valid() || this.busy()) return;
    this.previewEnd = this.end();
    try {
      video.currentTime = this.start();
      await video.play();
      this.status.set('Previewing your selected range.');
    } catch {
      this.previewEnd = null;
      this.status.set('The browser could not play this video.');
    }
  }

  tick(video: HTMLVideoElement) {
    if (this.recording && (video.currentTime >= this.end() || video.ended)) {
      this.finish(video);
    } else if (this.previewEnd !== null && (video.currentTime >= this.previewEnd || video.ended)) {
      const end = this.previewEnd;
      this.previewEnd = null;
      video.pause();
      video.currentTime = end;
      this.status.set('Range preview complete.');
    }
  }

  async record(video: CaptureVideo) {
    if (!this.valid() || this.busy() || !this.supported(video)) return;
    const job = ++this.job;
    this.previewEnd = null;
    this.clearDownload();
    this.busy.set(true);
    this.recordingVideo = video;
    this.status.set('Preparing your local export…');
    video.pause();
    try {
      await this.seek(video, this.start());
      if (job !== this.job) return;
      const capture = video.captureStream ?? video.mozCaptureStream;
      const stream = this.stream = capture!.call(video);
      if (!stream.getVideoTracks().length) throw new Error('No capturable video track');
      const hasAudio = stream.getAudioTracks().length > 0;
      const mimeType = this.recordingType()!;
      const recorder = this.recording = new MediaRecorder(stream, { mimeType });
      const chunks: Blob[] = [];
      let reachedEnd = false;
      recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
      recorder.onerror = () => this.exportError(job, video);
      recorder.onstop = () => {
        if (job !== this.job) return;
        reachedEnd ||= video.currentTime >= this.end() || video.ended;
        this.cleanup();
        if (!reachedEnd) {
          this.status.set('Recording stopped before the end of the selected range. No clip was saved.');
          return;
        }
        if (!chunks.length) {
          this.status.set('No playable data was recorded. Try a longer range or a different browser.');
          return;
        }
        const type = recorder.mimeType || mimeType;
        const url = URL.createObjectURL(new Blob(chunks, { type }));
        this.download.set({ url, name: type.startsWith('video/mp4') ? 'trimmed-clip.mp4' : 'trimmed-clip.webm' });
        this.status.set(hasAudio ? 'Clip ready to download.' : 'Clip ready to download. No audio track was available to capture.');
      };
      this.deadline = window.setTimeout(() => this.exportError(job, video), (this.end() - this.start() + 8) * 1000);
      recorder.start();
      await video.play();
      if (job !== this.job || !this.recording || recorder.state === 'inactive') return;
      this.status.set(hasAudio ? 'Recording your clip locally…' : 'Recording video only. No audio track was available to capture.');
      const watch = () => {
        if (job !== this.job || !this.recording || recorder.state === 'inactive') return;
        this.tick(video);
        if (recorder.state === 'recording') this.monitor = requestAnimationFrame(watch);
      };
      this.monitor = requestAnimationFrame(watch);
    } catch {
      this.exportError(job, video);
    }
  }

  cancel(video: HTMLVideoElement) {
    this.abort(video);
    this.status.set('Export canceled.');
  }

  ngOnDestroy() {
    this.abort(this.recordingVideo);
    this.clearDownload();
    this.releaseSource();
  }

  private seek(video: HTMLVideoElement, time: number) {
    if (!video.seeking && Math.abs(video.currentTime - time) < .001) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const done = () => { reset(); resolve(); };
      const fail = () => { reset(); reject(new Error('Could not seek')); };
      const timeout = window.setTimeout(fail, 5000);
      const reset = () => {
        window.clearTimeout(timeout);
        video.removeEventListener('seeked', done);
        this.cancelWait = undefined;
      };
      this.cancelWait = fail;
      video.addEventListener('seeked', done);
      video.currentTime = time;
    });
  }

  private recordingType() {
    return ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find(type => MediaRecorder.isTypeSupported(type));
  }

  private finish(video: HTMLVideoElement) {
    if (this.recording?.state !== 'recording') return;
    video.pause();
    window.clearTimeout(this.deadline);
    this.recording.stop();
  }

  private exportError(job: number, video: HTMLVideoElement) {
    if (job !== this.job) return;
    this.abort(video);
    this.status.set('This clip could not be exported. Keep the tab visible, try a different file, or use another browser.');
  }

  private abort(video: HTMLVideoElement | null) {
    this.job++;
    this.cancelWait?.();
    if (this.recording && this.recording.state !== 'inactive') this.recording.stop();
    video?.pause();
    this.cleanup();
  }

  private cleanup() {
    cancelAnimationFrame(this.monitor);
    window.clearTimeout(this.deadline);
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    this.recording = null;
    this.recordingVideo = null;
    this.busy.set(false);
  }

  private clearDownload() {
    const current = this.download();
    if (current) URL.revokeObjectURL(current.url);
    this.download.set(null);
  }

  private releaseSource() {
    const current = this.source();
    if (current) URL.revokeObjectURL(current);
    this.source.set(null);
  }
}
