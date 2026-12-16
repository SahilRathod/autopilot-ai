export function trimLength(start: number, end: number, duration: number): number | null {
  const length = end - start;
  // Match the API: accept decimal edge cases without widening the real range.
  const tolerance = 1e-10;
  return Number.isFinite(start) && Number.isFinite(end) && Number.isFinite(duration)
    && start >= 0 && end <= duration && length >= 0.1-tolerance && length <= 120+tolerance
    ? Math.min(120, Math.max(0.1, length)) : null;
}

export function mediaTime(seconds: number): string {
  if (!Number.isFinite(seconds)) return '—';
  const millis = Math.round(Math.max(0, seconds) * 1000);
  const hours = Math.floor(millis / 3_600_000);
  const unit = (value: number, size = 2) => String(value).padStart(size, '0');
  return (hours ? hours + ':' : '') + unit(Math.floor(millis / 60_000) % 60) + ':'
    + unit(Math.floor(millis / 1000) % 60) + '.' + unit(millis % 1000, 3);
}

export function mediaBase(workspace: number, channel: number): string {
  return '/api/v1/workspaces/' + workspace + '/channels/' + channel + '/media';
}
