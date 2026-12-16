export interface ReadyExport { job_id:number; title:string; format:string; total_seconds:number }
export interface LocalPlan {
  id:number; job_id:number; title:string; scheduled_at:string; remote_channel_id:string;
  state:'draft'|'cancelled'; visibility:'private'; execution_enabled:false;
}
export interface PlanInput {
  job_id:number; scheduled_at:string; title:string; description:string;
  video_rights_confirmed:boolean; audio_basis:'owned'|'licensed'|'silent'; audio_rights_confirmed:boolean;
}

export function scheduledUtc(value:string, now=Date.now()):string|null {
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value))return null;
  const date=new Date(value), time=date.getTime();
  if(!Number.isFinite(time)||time<=now||time>now+365*86400000)return null;
  const wallTime=new Date(time-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
  if(wallTime!==value)return null;
  return date.toISOString().replace('.000Z','Z');
}

export function schedulerClient(transport:typeof fetch=fetch){
  async function request<T>(w:number,c:number,endpoint:string,body?:object):Promise<T>{
    let reply:Response;
    try { reply=await transport('/api/v1/workspaces/'+w+'/channels/'+c+'/scheduler/'+endpoint,
      {method:body?'POST':'GET',cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(65000),
       ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})}); }
    catch{throw new Error('The local Scheduler API did not respond. Refresh before retrying a save or cancellation.');}
    const result=await reply.json().catch(()=>null);
    if(!reply.ok||result===null)throw new Error(typeof result?.detail==='string'?result.detail:'Could not complete the Scheduler request.');
    return result as T;
  }
  return {
    exports:(w:number,c:number)=>request<ReadyExport[]>(w,c,'eligible-exports'),
    plans:(w:number,c:number)=>request<LocalPlan[]>(w,c,'plans'),
    save:(w:number,c:number,body:PlanInput)=>request<LocalPlan>(w,c,'plans',body),
    cancel:(w:number,c:number,id:number)=>request<LocalPlan>(w,c,'plans/'+id+'/cancel',{})
  };
}
