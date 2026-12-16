export type ScriptFormat='short'|'long';
export interface ScriptFields { title:string; hook:string; script:string; outline:string[] }
export interface ScriptEdits { title:string; hook:string; script:string; outlineText:string }
export interface ScriptDraft extends ScriptFields {
  id:number; topic:string; format:ScriptFormat; revision:number;
  state:'draft'|'ready_for_studio'; source:'offline_template'; approved_at:string|null;
}
export interface ScriptCreate { request_id:string; topic:string; format:ScriptFormat }

export function readFields(edits:ScriptEdits):ScriptFields|null {
  const {title,hook,script}={title:edits.title.trim(),hook:edits.hook.trim(),script:edits.script.trim()};
  const outline=edits.outlineText.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  return !title||title.length>100||!hook||hook.length>1000||!script||script.length>12000||
    !outline.length||outline.length>12||outline.some(beat=>beat.length>350)
    ? null : {title,hook,script,outline};
}
export function sameFields(a:ScriptFields,b:ScriptFields):boolean {
  return a.title===b.title&&a.hook===b.hook&&a.script===b.script&&a.outline.length===b.outline.length&&
    a.outline.every((value,idx)=>value===b.outline[idx]);
}
export function hasRequiredPlaceholder(fields:ScriptFields):boolean {
  return [fields.title,fields.hook,fields.script,...fields.outline].some(value=>value.toLowerCase().includes('[required:'));
}
export function scriptsClient(transport:typeof fetch=fetch) {
  const p=(w:number,c:number)=>'/api/v1/workspaces/'+w+'/channels/'+c+'/studio/scripts/drafts';
  async function request<T>(path:string,body?:object):Promise<T>{
    let r:Response;
    try{
      r=await transport(path,{
        method:body?'POST':'GET',cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(30000),
        ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
      });
    }catch{throw new Error('The local Studio API did not respond. Check that Autopilot is running and try again.');}
    if(!r.ok){
      const error=await r.json().catch(()=>null);
      throw Object.assign(new Error(typeof error?.detail==='string'?error.detail:'The local Studio request failed.'),{status:r.status});
    }
    return await r.json() as T;
  }
  return {
    list:(w:number,c:number)=>request<ScriptDraft[]>(p(w,c)+'?limit=20'),
    get:(w:number,c:number,id:number)=>request<ScriptDraft>(p(w,c)+'/'+id),
    create:(w:number,c:number,body:ScriptCreate)=>request<ScriptDraft>(p(w,c),body),
    save:(w:number,c:number,id:number,revision:number,fields:ScriptFields)=>
      request<ScriptDraft>(p(w,c)+'/'+id+'/save',{expected_revision:revision,...fields}),
    approve:(w:number,c:number,id:number,revision:number)=>
      request<ScriptDraft>(p(w,c)+'/'+id+'/approve',{expected_revision:revision,approved:true}),
  };
}
