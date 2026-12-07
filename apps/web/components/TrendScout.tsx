'use client';

import {FormEvent,useState} from 'react';
import {api} from '../lib/api';

type Video={id:string;title:string;channel_title:string;published_at:string|null;views:string|null};
type Match={results:Video[];days:number;order:'viewCount'};
type Asset={id:number;filename:string};

export default function TrendScout({base}:{base:string}){
  const local=base.replace(/\/youtube$/,'');
  const [query,setQuery]=useState(''),[days,setDays]=useState('7');
  const [matches,setMatches]=useState<Match|null>(null),[selected,setSelected]=useState<Video|null>(null);
  const [assets,setAssets]=useState<Asset[]>([]),[asset,setAsset]=useState('');
  const [topic,setTopic]=useState(''),[due,setDue]=useState(''),[format,setFormat]=useState('short');
  const [source,setSource]=useState(''),[rights,setRights]=useState(false),[note,setNote]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  async function search(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(busy)return;
    setBusy(true);setError('');setNotice('');setSelected(null);setMatches(null);
    try{
      const data=await api<Match>(base+'/insights/discover?q='+encodeURIComponent(query.trim())+'&days='+days);
      setMatches(data);
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  }
  async function pick(video:Video){
    setBusy(true);setError('');setNotice('');setSelected(null);setRights(false);setNote('');setAsset('');setSource('');setTopic('');
    try{
      setAssets(await api<Asset[]>(local+'/media/assets'));
      setSelected(video);
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  }
  async function plan(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!selected||!rights||!source||!asset||busy)return;
    setBusy(true);setError('');setNotice('');
    try{
      await api(local+'/operator/tasks',{method:'POST',body:JSON.stringify({topic,format,
        due_at:due ? new Date(due).toISOString() : null,asset_id:Number(asset),clip_seconds:format==='short'?8:20,
        reference:{video_id:selected.id,source,rights_confirmed:true,rights_note:note}})});
      setNotice('Draft saved in Content Planner. No video was downloaded or uploaded.');setSelected(null);
      setTopic('');setDue('');setNote('');setRights(false);
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  }
  return <section className="assembly-results stack-form">
    <h3>YouTube Discovery</h3>
    <p>Find recent high-view references. View counts come from YouTube; they don’t predict virality. Edit your own source files, not the search results.</p>
    <form className="stack-form" onSubmit={search}>
      <label>Search a topic<input value={query} onChange={e=>setQuery(e.target.value)} required minLength={2} maxLength={100} /></label>
      <label>Published within<select value={days} onChange={e=>setDays(e.target.value)}><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select></label>
      <button type="submit" className="button outline" disabled={busy||query.trim().length<2}>Find YouTube references</button>
    </form>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {matches?.results.length===0&&<p>No public videos matched in the last {matches.days} days.</p>}
    {matches?.results.map(v=><div className="job-row" key={v.id}><div className="job-main">
      <strong>{v.title}</strong><p>{v.channel_title} · {v.published_at?new Date(v.published_at).toLocaleDateString():'Date unavailable'} · {v.views??'Unavailable'} views</p>
      <a href={'https://www.youtube.com/watch?v='+v.id} target="_blank" rel="noreferrer">Watch reference on YouTube</a>
    </div><button type="button" className="button outline small" disabled={busy} onClick={()=>pick(v)}>Plan an original draft</button></div>)}
    {selected&&<form className="stack-form" onSubmit={plan}>
      <h4>Reference: {selected.title}</h4>
      <label>Original video topic<input required minLength={3} maxLength={180} value={topic} onChange={e=>setTopic(e.target.value)}/></label>
      <label>Draft format<select value={format} onChange={e=>setFormat(e.target.value)}><option value="short">Short</option><option value="long">Long-form</option></select></label>
      <label>Draft time (local; blank means now)<input type="datetime-local" value={due} onChange={e=>setDue(e.target.value)}/></label>
      <label>Registered local footage<select required value={asset} onChange={e=>{setAsset(e.target.value);setRights(false);setNote('');}}>
        <option value="">Choose a file</option>{assets.map(x=><option key={x.id} value={x.id}>{x.filename}</option>)}</select></label>
      {!assets.length&&<p>Register a file in Media Studio first. A reference link cannot be rendered.</p>}
      <label>Footage rights<select required value={source} onChange={e=>{setSource(e.target.value);setRights(false);setNote('');}}>
        <option value="">Choose the source</option><option value="owned">My original recording or stream</option>
        <option value="licensed">Licensed file I provided</option></select></label>
      {source==='licensed'&&<label>License or permission reference<textarea required minLength={3} maxLength={500} value={note} onChange={e=>setNote(e.target.value)} /></label>}
      <label><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)}/> I have permission to edit and publish this footage and its audio.</label>
      <button type="submit" className="button primary" disabled={busy||!rights||!source||!asset||(source==='licensed'&&note.trim().length<3)}>Schedule reference-based draft</button>
    </form>}
  </section>;
}
