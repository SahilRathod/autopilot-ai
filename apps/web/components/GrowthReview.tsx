'use client';

import {FormEvent,useState} from 'react';
import {api} from '../lib/api';

type Period={engaged_views:number|null;reported_days:number;average_view_percentage:number|null};
type Review={format:'short'|'long';previous:Period;current:Period;change_pp:number|null;experiment:'payoff_first'|null};
type Report={start_date:string;end_date:string;reviews:Review[]};
type Asset={id:number;filename:string};
const labels={short:'Shorts',long:'Regular videos (non-Shorts)'};
const percent=(n:number|null)=>n===null?'Unavailable':n+'%';

export default function GrowthReview({base,authorized}:{base:string;authorized:boolean}){
  const [report,setReport]=useState<Report|null>(null);
  const [format,setFormat]=useState<Review['format']|null>(null);
  const [assets,setAssets]=useState<Asset[]>([]);
  const [topic,setTopic]=useState(''),[due,setDue]=useState(''),[asset,setAsset]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const studio=base.replace(/\/youtube$/,'');
  async function load(){
    if(busy)return;
    setBusy(true);setError('');setNotice('');setFormat(null);setReport(null);
    try{
      const [review,media]=await Promise.all([api<Report>(base+'/insights/growth'),api<Asset[]>(studio+'/media/assets')]);
      setReport(review);setAssets(media);
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  }
  async function schedule(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!format||busy)return;
    setBusy(true);setError('');setNotice('');
    try{
      await api(studio+'/operator/tasks',{method:'POST',body:JSON.stringify({topic,format,
        due_at:new Date(due).toISOString(),asset_id:asset?Number(asset):null,clip_seconds:8,
        experiment:'payoff_first'})});
      setNotice('Draft scheduled in Content Planner. Nothing was uploaded.');setFormat(null);setTopic('');setDue('');setAsset('');
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  }
  return <section className="assembly-results stack-form">
    <h3>Weekly Growth Review</h3>
    <p>Compare two requested seven-day windows. We allow three days for reporting lag. This measures average viewing, not where viewers stopped watching.</p>
    <button type="button" className="button outline" disabled={!authorized||busy} onClick={load}>Compare recent weeks</button>
    {!authorized&&<small>Authorize read-only YouTube Analytics to compare weeks.</small>}
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {report&&<p>Requested dates: {report.start_date} to {report.end_date}.</p>}
    {report?.reviews.map(r=><div key={r.format} className="tip">
      <strong>{labels[r.format]}</strong>
      <p>Average viewed: {percent(r.previous.average_view_percentage)} → {percent(r.current.average_view_percentage)}.</p>
      <small>Reported engaged views: {r.previous.engaged_views??'Unavailable'} → {r.current.engaged_views??'Unavailable'} · coverage: {r.previous.reported_days}/7 → {r.current.reported_days}/7 days.</small>
      {r.change_pp===null?<p>Not enough comparable data to recommend a change.</p>:<p>Change: {r.change_pp>0?'+':''}{r.change_pp} percentage points. This is not proof of cause.</p>}
      {r.experiment&&<><p>Test a payoff-first opening in the next draft, while keeping the topic and duration comparable.</p><button type="button" className="button outline" disabled={busy} onClick={()=>setFormat(r.format)}>Plan a {r.format==='short'?'Short':'regular video'} experiment</button></>}
    </div>)}
    {format&&<form className="stack-form" onSubmit={schedule}>
      <label>Video topic<input required minLength={3} maxLength={180} value={topic} onChange={e=>setTopic(e.target.value)} /></label>
      <label>Prepare draft at (your local time)<input required type="datetime-local" value={due} onChange={e=>setDue(e.target.value)} /></label>
      <label>Use registered footage (optional)<select value={asset} onChange={e=>setAsset(e.target.value)}><option value="">Draft only</option>
        {assets.map(a=><option key={a.id} value={a.id}>{a.filename}</option>)}</select></label>
      <button type="submit" className="button primary" disabled={busy}>Schedule draft for review</button>
    </form>}
  </section>;
}
