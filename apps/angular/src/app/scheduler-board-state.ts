export interface ReadyExport { job_id:number; title:string; format:string; total_seconds:number }
export interface LocalPlan {
  id:number; job_id:number; title:string; scheduled_at:string; remote_channel_id:string;
  description:string; export_filename:string; export_bytes:number; export_sha256:string;
  state:'draft'|'cancelled'; visibility:'private'; execution_enabled:false;
}
export interface PlanInput {
  job_id:number; scheduled_at:string; title:string; description:string;
  video_rights_confirmed:boolean; audio_basis:'owned'|'licensed'|'silent'; audio_rights_confirmed:boolean;
}

export interface TransferInputs {made_for_kids:boolean; category_id:string}
export interface TransferPlan {
  plan_id:number; export_filename:string; export_bytes:number; export_sha256:string;
  title:string; description:string; channel_title:string; remote_channel_id:string; transfer_at_utc:string;
}
export interface FrozenReview extends TransferPlan, TransferInputs {
  job_id:number; workspace_id:number; local_channel_id:number; visibility:'private';
  video_rights_confirmed:boolean; audio_basis:PlanInput['audio_basis']; audio_rights_confirmed:boolean;
  execution_enabled:false; review_digest:string;
}
export type TransferState='not_queued'|'pending'|'uploading'|'uploaded'|'cancelled'|'failed'|'interrupted'|'review_required';
export interface TransferReceipt {plan_id:number;state:TransferState;visibility:'private';transfer_at_utc:string;
  publish_at_utc:null;youtube_video_id:string|null;verify_in_youtube_studio:boolean}
export interface TransferCollection {upload_authorized:boolean;plans:TransferReceipt[]}

export function reviewMatches(review:FrozenReview,plan:LocalPlan,w:number,c:number,inputs:TransferInputs){
  return review?.plan_id===plan.id&&review.job_id===plan.job_id&&review.workspace_id===w&&review.local_channel_id===c&&
    review.remote_channel_id===plan.remote_channel_id&&review.title===plan.title&&review.description===plan.description&&
    review.export_filename===plan.export_filename&&review.export_bytes===plan.export_bytes&&review.export_sha256===plan.export_sha256&&
    review.transfer_at_utc===plan.scheduled_at&&review.visibility==='private'&&
    review.made_for_kids===inputs.made_for_kids&&review.category_id===inputs.category_id&&/^[a-f0-9]{64}$/.test(review.review_digest);
}

export function transferLabel(s:TransferState):string {
  return {not_queued:'Local plan only',pending:'Queued privately',uploading:'Transferring privately',
    uploaded:'Uploaded privately',cancelled:'Private transfer cancelled',failed:'Transfer failed',
    interrupted:'Transfer interrupted',review_required:'Needs verification in YouTube Studio'}[s];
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
  async function request<T>(w:number,c:number,endpoint:string,body?:object,allowMissing=false):Promise<T>{
    let reply:Response;
    try { reply=await transport('/api/v1/workspaces/'+w+'/channels/'+c+'/scheduler/'+endpoint,
      {method:body?'POST':'GET',cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(65000),
       ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})}); }
    catch{throw new Error('The local Scheduler API did not respond. Refresh before retrying a save or cancellation.');}
    if(allowMissing&&reply.status===404)return null as T;
    const result=await reply.json().catch(()=>null);
    if(!reply.ok||result===null)throw new Error(typeof result?.detail==='string'?result.detail:'Could not complete the Scheduler request.');
    return result as T;
  }
  return {
    exports:(w:number,c:number)=>request<ReadyExport[]>(w,c,'eligible-exports'),
    plans:(w:number,c:number)=>request<LocalPlan[]>(w,c,'plans'),
    save:(w:number,c:number,body:PlanInput)=>request<LocalPlan>(w,c,'plans',body),
    cancel:(w:number,c:number,id:number)=>request<LocalPlan>(w,c,'plans/'+id+'/cancel',{}),
    transfers:(w:number,c:number)=>request<TransferCollection|null>(w,c,'private',undefined,true),
    prepareTransfer:(w:number,c:number,id:number,inputs:TransferInputs)=>request<FrozenReview>(w,c,'private/'+id+'/review',inputs),
    queueTransfer:(w:number,c:number,id:number,review:FrozenReview)=>request<TransferReceipt>(w,c,'private/'+id+'/queue',
      {review,expected_remote_channel_id:review.remote_channel_id,private_upload_approved:true}),
    cancelTransfer:(w:number,c:number,id:number)=>request<TransferReceipt>(w,c,'private/'+id+'/cancel',{})
  };
}
