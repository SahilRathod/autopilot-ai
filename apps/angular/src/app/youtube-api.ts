import { Injectable } from '@angular/core';

export interface Profile { id:number; name:string }
export type Count = number | string | null;
export interface LinkStatus {
  configured:boolean; windows_supported:boolean; connected:boolean; analytics_authorized:boolean; upload_authorized:boolean; manage_authorized:boolean;
  channel: null | { id:string; title:string; subscriber_count:Count; video_count:Count; view_count:Count };
}
export interface Video {
  id:string; title:string; published_at:string|null; privacy:string|null; views:Count; likes:Count; comments:Count;
  duration?:string|null; thumbnail_url?:string|null; description?:string|null; tags?:string[]|null;
  category_id?:string|null; definition?:'hd'|'sd'|null; captions?:boolean|null;
  upload_status?:'deleted'|'failed'|'processed'|'rejected'|'uploaded'|null; publish_at?:string|null;
}
export interface Snapshot {
  fetched_at:string; channel:{id:string; title:string; subscribers:Count; views:Count; public_videos:Count};
  videos:Video[]; more_uploads:boolean;
}
export const reportLabels = {
  views: 'Views', estimatedMinutesWatched: 'Estimated minutes watched',
  averageViewDuration: 'Average view duration (seconds)', averageViewPercentage: 'Average percentage viewed',
  subscribersGained: 'Subscribers gained', subscribersLost: 'Subscribers lost'
} as const;
export type ReportMetric = keyof typeof reportLabels;
export interface ChannelReport {
  channel_id:string; start_date:string; end_date:string; fetched_at:string;
  metrics:Partial<Record<ReportMetric,number|null>>;
}
interface GrowthWindow {
  engagedViews:number|null; averageViewPercentage:number|null; reported_days:number;
}
export interface EditorialGrowth {
  channel_id:string; time_zone:string;
  previous:{start_date:string;end_date:string}; recent:{start_date:string;end_date:string};
  formats:{content_type:'SHORTS'|'VIDEO_ON_DEMAND';previous:GrowthWindow;latest:GrowthWindow;comparison_ready:boolean}[];
}
export interface DiscoveryResult {id:string;title:string;channel_title:string;published_at:string|null;views:Count}
export interface Discovery {results:DiscoveryResult[];days:7|30;order:'viewCount'}
export type Transport = typeof fetch;
const scope=(w:number,c:number)=>'/workspaces/'+w+'/channels/'+c+'/youtube';
export class YouTubeError extends Error {
  constructor(message:string,readonly status:number){super(message);}
}
export function client(transport:Transport = fetch) {
  async function req<T>(path:string, body?:object):Promise<T> {
    let response:Response;
    try {
      response=await transport('/api/v1'+path, {
        method:body?'POST':'GET',cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(35000),
        ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
      });
    } catch { throw new YouTubeError('The local Autopilot API did not respond. Check that it is running and try again.',0); }
    if(!response.ok){
      const detail=await response.json().catch(()=>null);
      throw new YouTubeError(typeof detail?.detail==='string'?detail.detail:'Autopilot API request failed.',response.status);
    }
    try { return await response.json() as T; }
    catch { throw new YouTubeError('The local API returned an unexpected response.',response.status); }
  }
  return {
    workspaces:()=>req<Profile[]>('/workspaces'),
    channels:(w:number)=>req<Profile[]>('/workspaces/'+w+'/channels'),
    newWorkspace:(name:string)=>req<Profile>('/workspaces',{name}),
    newProfile:(w:number,name:string,niche:string)=>req<Profile>('/workspaces/'+w+'/channels',{name,niche,language:'Hinglish'}),
    status:(w:number,c:number)=>req<LinkStatus>(scope(w,c)),
    snapshot:(w:number,c:number)=>req<Snapshot>(scope(w,c)+'/insights'),
    authorizeAnalytics:(w:number,c:number)=>req<{authorization_url:string}>(scope(w,c)+'/authorize-analytics',{}),
    discover:(w:number,c:number,query:string,days:7|30)=>req<Discovery>(scope(w,c)+'/insights/discover?'+
      new URLSearchParams({q:query.trim(),days:String(days)})),
    report:(w:number,c:number)=>req<ChannelReport>(scope(w,c)+'/insights/report'),
    editorialGrowth:(w:number,c:number)=>req<EditorialGrowth>(scope(w,c)+'/insights/editorial-growth'),
    connect:(w:number,c:number)=>req<{authorization_url:string;expires_in:number}>(scope(w,c)+'/connect',{}),
    disconnect:(w:number,c:number)=>req<object>(scope(w,c)+'/disconnect',{}),
    forget:(w:number,c:number)=>req<object>(scope(w,c)+'/forget',{}),
  };
}
export function consentUrl(value:string, analytics=false):string {
  const url=new URL(value);
  const scopes=url.searchParams.get('scope')?.trim().split(/\s+/);
  const allowed=['https://www.googleapis.com/auth/youtube.readonly',...(analytics?['https://www.googleapis.com/auth/yt-analytics.readonly']:[])];
  if(url.protocol!=='https:'||url.host!=='accounts.google.com'||url.pathname!=='/o/oauth2/v2/auth'||url.username||url.password||
    url.searchParams.getAll('scope').length!==1|| scopes?.length!==allowed.length||!allowed.every(scope=>scopes.includes(scope))){
    throw new Error('Unexpected Google authorization link. No permissions requested.');
  }
  return url.href;
}
export function metric(v:Count|undefined):string {
  if(v===null||v===undefined||String(v).trim()===''||!Number.isFinite(Number(v))) return '—';
  const value=typeof v==='string' && /^[0-9]{1,20}$/.test(v) ? BigInt(v) : Number(v);
  return new Intl.NumberFormat('en-IN').format(value);
}
@Injectable({providedIn:'root'})
export class YouTubeApi { readonly api = client(); }
