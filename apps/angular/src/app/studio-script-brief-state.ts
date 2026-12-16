export interface ApprovedBrief {
  id:number; state:'ready_for_studio'; title:string; hook:string; script:string;
  outline:string[]; source:'offline_template';
}
export function scriptId(raw:string|null):number|null {
  if(raw===null||! /^[1-9]\d*$/.test(raw))return null;
  const id=Number(raw);
  return Number.isSafeInteger(id)&&id>0?id:null;
}
export function approvedBrief(raw:unknown,id:number):ApprovedBrief|null {
  if(!raw||typeof raw!=='object')return null;
  const value=raw as Partial<ApprovedBrief>;
  if(value.id!==id||value.state!=='ready_for_studio'||value.source!=='offline_template'
      ||typeof value.title!=='string'||typeof value.hook!=='string'||typeof value.script!=='string'
      ||!Array.isArray(value.outline)||!value.outline.every(beat=>typeof beat==='string'))return null;
  return {id,state:value.state,source:value.source,title:value.title,hook:value.hook,script:value.script,outline:value.outline};
}
