import type { Count, Video } from './youtube-api';

export interface UploadFilters { query:string; visibility:string; date:string; sort:string }
export const defaultFilters:UploadFilters = {query:'',visibility:'all',date:'all',sort:'newest'};
const idPattern = /^[A-Za-z0-9_-]{11}$/;
const timestamp = (value:string|null) => value ? Date.parse(value) : NaN;

function count(value:Count):bigint|null {
  const s=String(value);
  return /^\d+$/.test(s) ? BigInt(s) : null;
}

export function filterUploads(videos:readonly Video[], filters:UploadFilters, fetchedAt:string):Video[] {
  const query=filters.query.trim().toLowerCase();
  const since=timestamp(fetchedAt)-Number(filters.date)*86_400_000;
  const matches=videos.filter(video=>
    video.title.toLowerCase().includes(query)
    && (filters.visibility==='all' || (video.privacy??'unknown')===filters.visibility)
    && (filters.date==='all' || timestamp(video.published_at)>=since));
  return matches.sort((a,b)=>{
    const at=timestamp(a.published_at),bt=timestamp(b.published_at);
    const dates=Number.isNaN(at) ? (Number.isNaN(bt)?0:1) : Number.isNaN(bt)?-1 : filters.sort==='oldest'?at-bt:bt-at;
    if(filters.sort!=='views')return dates;
    const av=count(a.views),bv=count(b.views);
    return av===bv ? dates : av===null ? 1 : bv===null ? -1 : av>bv ? -1 : 1;
  });
}

export function formatDuration(value:string|null|undefined):string|null {
  if(!value)return null;
  const match=/^P(?=[\dT])(?:(\d{1,8})D)?(?:T(?=\d)(?:(\d{1,8})H)?(?:(\d{1,8})M)?(?:(\d{1,8})S)?)?$/.exec(value);
  if(!match)return null;
  const [,days,hours,minutes,seconds]=match.map(Number);
  const total=(days||0)*86_400+(hours||0)*3_600+(minutes||0)*60+(seconds||0);
  const h=Math.floor(total/3600);
  const mm=String(Math.floor(total/60)%60);
  const ss=String(total%60).padStart(2,'0');
  return h ? h+':'+mm.padStart(2,'0')+':'+ss : mm+':'+ss;
}

export function videoHref(id:string):string|null {
  return idPattern.test(id) ? 'https://www.youtube.com/watch?v='+id : null;
}

export function videoThumbnail(value:string|null|undefined,id:string):string|null {
  if(!value || !/^[!-~]{1,2048}$/.test(value) || value.includes('\\') || value.includes('#') || !idPattern.test(id)) return null;
  const match=/^https:\/\/(?:i\.ytimg\.com|img\.youtube\.com)\/(?:vi|vi_webp)\/([A-Za-z0-9_-]{11})\/[A-Za-z0-9_-]+\.(?:jpg|webp)(?:\?.*)?$/.exec(value);
  return match?.[1]===id ? value : null;
}
