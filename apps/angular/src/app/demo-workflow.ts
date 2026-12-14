export type RightsBasis = '' | 'owned' | 'licensed' | 'generated' | 'none' | 'reference-only';

export interface RightsEntry {
  basis: RightsBasis;
  source: string;
  evidence: string;
  attribution: string;
}

export interface DemoDraft {
  title: string;
  footage: RightsEntry;
  audio: RightsEntry;
  scheduleAt: string;
}

interface Preflight {
  ready: boolean;
  errors: string[];
}

/** Creator-supplied rights checklist only. It does not inspect content or run YouTube Checks. */
export function rightsPreflight(draft: DemoDraft): Preflight {
  const errors: string[] = [];
  if (!draft.title.trim()) errors.push('Enter a working draft title.');

  const assets: ReadonlyArray<readonly ['Footage' | 'Audio', RightsEntry]> = [
    ['Footage', draft.footage],
    ['Audio', draft.audio],
  ];
  for (const [label, entry] of assets) {
    const { basis, source, evidence, attribution } = entry;
    switch (basis) {
      case 'owned':
      case 'generated':
      case 'licensed':
        if (!source.trim()) errors.push(`${label}: enter the source of the asset.`);
        if (basis === 'licensed' && !evidence.trim()) errors.push(`${label}: record the license or permission.`);
        break;
      case 'none':
        if (label === 'Footage') errors.push('Footage: the draft needs footage with a valid rights declaration.');
        else if ([source, evidence, attribution].some(value => value.trim())) {
          errors.push('Audio: clear the audio details if the draft does not use audio.');
        }
        break;
      case 'reference-only':
        errors.push(`${label}: reference material is not cleared for use. Use an authorized file instead.`);
        break;
      default:
        errors.push(`${label}: choose the applicable rights basis.`);
    }
  }
  return { ready: !errors.length, errors };
}

function parseSchedule(value: string): number {
  // datetime-local interpretations follow the browser time zone; explicit offsets avoid ambiguity.
  const match = /^([1-9]\d{3})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})?$/.exec(value.trim());
  if (!match) return NaN;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction, zone] = match;
  const [year, month, day, hour, minute, second] = [yearText, monthText, dayText, hourText, minuteText, secondText ?? '0'].map(Number);
  const milliseconds = Number((fraction ?? '').padEnd(3, '0'));
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return NaN;

  const utc = new Date(Date.UTC(year, month - 1, day, hour, minute, second, milliseconds));
  if (utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== day) return NaN;
  if (!zone) {
    const local = new Date(year, month - 1, day, hour, minute, second, milliseconds);
    if (local.getDate() !== day || local.getHours() !== hour || local.getMinutes() !== minute) return NaN;
    return local.getTime();
  }
  if (zone === 'Z') return utc.getTime();

  const [zoneHours, zoneMinutes] = zone.slice(1).split(':').map(Number);
  if (zoneHours > 14 || zoneMinutes > 59 || (zoneHours === 14 && zoneMinutes !== 0)) return NaN;
  const offset = (zoneHours * 60 + zoneMinutes) * (zone.startsWith('-') ? -1 : 1);
  return utc.getTime() - offset * 60_000;
}

/** Plans a demo date only; never uploads, schedules with YouTube, or changes visibility. */
export function schedulePreflight(draft: DemoDraft, now = Date.now()): Preflight & { scheduleIso: string | null } {
  const { errors } = rightsPreflight(draft);
  const candidate = parseSchedule(draft.scheduleAt);
  if (!Number.isFinite(candidate)) errors.push('Enter a valid scheduled date and time.');
  else if (!Number.isFinite(now) || candidate <= now) errors.push('The scheduled time must be in the future.');
  if (errors.length) return { ready: false, errors, scheduleIso: null };
  return { ready: true, errors, scheduleIso: new Date(candidate).toISOString() };
}
