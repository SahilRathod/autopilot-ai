'use client';
import {type FormEvent,useEffect,useState} from 'react';
import {api} from '../lib/api';

type Asset={id:number;filename:string};
type Rule={enabled:boolean;topic:string;format:'short'|'long'|'both';every_days:number;searches_youtube:boolean;asset_ids:number[];next_due:string;state:string;last_task_id:number|null;drafts_created:number};

export default function RecurringProduction({base,assets,onChanged}:{base:string;assets:Asset[];onChanged?:(running:boolean)=>void}){
  const url=base+'/operator/recurring';
  const [rule,setRule]=useState<Rule|null>(null);
  const [topic,setTopic]=useState(''),[format,setFormat]=useState<'short'|'long'|'both'>('short');
  const [days,setDays]=useState(''),[search,setSearch]=useState(false),[ids,setIds]=useState<number[]>([]);
  const [rights,setRights]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [loaded,setLoaded]=useState(false);
  useEffect(()=>{
    let active=true, initial=true;
    let timer:ReturnType<typeof setTimeout>;
    async function refresh(){
      try{
        const r=await api<Rule|null>(url);
        if(!active)return;
        setRule(r);
        if(initial&&r){setTopic(r.topic);setFormat(r.format);setDays(String(r.every_days));setSearch(r.searches_youtube);setIds(r.asset_ids);}
        if(initial)setError('');
        initial=false;
        setLoaded(true);
      }catch(e){if(active&&initial)setError(e instanceof Error?e.message:String(e));}
      finally{if(active)timer=setTimeout(refresh,4000);}
    }
    void refresh();
    return()=>{active=false;clearTimeout(timer);};
    // Parent keys this component to its channel; do not reset edits when polling.
  },[url]);
  async function update(e?:FormEvent){
    e?.preventDefault();setBusy(true);setError('');
    try{
      const r=await api<Rule|null>(e?url:url+'/pause',e?{method:'PUT',body:JSON.stringify({
        topic,format,every_days:Number(days),searches_youtube:search,asset_ids:ids,rights_confirmed:rights
      })}:{method:'POST'});
      setRule(r);setRights(false);onChanged?.(Boolean(r?.enabled));
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  }
  const state=rule?.state==='needs_footage'?'Add unused footage to keep the schedule going.'
    :rule?.state==='youtube_unavailable'?'YouTube lookup failed. The worker will retry without using a recording.'
    :rule?.enabled?'Active. The worker prepares drafts even with this tab closed.':'Not running.';
  return <section className="panel stack-form recurring-production">
    <h2>Recurring drafts</h2>
    <p>Set the topic and cadence once. The worker prepares one review draft per run from a recording you select below. It never uploads or publishes from this rule.</p>
    <p role="status">{loaded?state:"Checking schedule…"}{rule?.enabled?' Next check: '+new Date(rule.next_due).toLocaleString()+'.':''}</p>
    {rule&&<p>{rule.drafts_created} production {rule.drafts_created===1?'task':'tasks'} created. {rule.last_task_id!==null?'Latest task #'+rule.last_task_id+'.':''} See the content calendar for progress.</p>}
    {error&&<p className="notice danger" role="alert">{error}</p>}
    <form className="stack-form" onSubmit={update}>
      <label>Topic to cover<input required minLength={3} maxLength={100} value={topic} onChange={e=>setTopic(e.target.value)}/></label>
      <label>Video format<select value={format} onChange={e=>setFormat(e.target.value as Rule['format'])}><option value="short">Short</option><option value="long">Long-form</option><option value="both">Alternate Shorts and long-form</option></select></label>
      <label>Days between drafts<input required type="number" min={1} max={30} step={1} value={days} onChange={e=>setDays(e.target.value)}/></label>
      <label className="recurring-check"><input type="checkbox" checked={search} onChange={e=>setSearch(e.target.checked)}/> Attach a recent YouTube search result as a reference only</label>
      <fieldset><legend>Recordings you own (up to 30)</legend>
        {!assets.length&&<p>Register a recording before starting this schedule.</p>}
        {assets.map(a=><label key={a.id} className="recurring-check">
          <input type="checkbox" checked={ids.includes(a.id)} disabled={ids.length>=30&&!ids.includes(a.id)} onChange={e=>{
            setIds(old=>e.target.checked?[...old,a.id]:old.filter(id=>id!==a.id));setRights(false);
          }}/> {a.filename}
        </label>)}
      </fieldset>
      <label className="recurring-check"><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)}/> I own these recordings and have permission to edit and publish everything in them, including audio.</label>
      <div className="inline-form">
        <button className="button primary" disabled={!loaded||busy||!rights||!ids.length}>{rule?.enabled?'Update schedule':'Start recurring drafts'}</button>
        {rule?.enabled&&<button type="button" className="button outline" disabled={busy} onClick={()=>void update()}>Pause future drafts</button>}
      </div>
    </form>
  </section>;
}
