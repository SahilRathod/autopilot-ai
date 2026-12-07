'use client';

import {type FormEvent,useCallback,useEffect,useRef,useState} from 'react';
import {api,type Channel,type ProductionJob} from '../lib/api';
import DraftContentEditor from './DraftContentEditor';
import PrivateUploadPanel from './PrivateUploadPanel';
import RecurringProduction from './RecurringProduction';
import styles from './ChannelDesk.module.css';

type Asset={id:number;filename:string};
type Task={id:number;topic:string;format:'short'|'long';state:string;job_id:number|null;asset_id:number|null;candidate_ids:number[];error:string|null;reference:{video_id:string}|null};
type Render={job_id:number;state:string;error:string|null};
type Upload={job_id:number;state:string;title:string};
type Rule={enabled:boolean;topic:string;next_due:string;state:string;every_days:number};
type YouTube={connected:boolean;upload_authorized:boolean;analytics_authorized:boolean;channel:{id:string;title:string}|null};
type Clip={id:number;start_seconds:number;duration_seconds:number};
type Content={draft_id:number;result:{title:string;hook:string;script:string;description:string;research_needed:string[]}};
type Data={assets:Asset[];tasks:Task[];jobs:ProductionJob[];renders:Render[];rule:Rule|null;youtube:YouTube|null;uploads:Upload[]};

function phase(t:Task,render?:Render,job?:ProductionJob,upload?:Upload){
  if(upload)return ({
    pending:'Private upload scheduled',uploading:'Uploading privately',uploaded:'Uploaded privately',
    failed:'Upload needs attention',interrupted:'Upload needs attention',review_required:'Upload needs attention',cancelled:'Upload cancelled'
  } as Record<string,string>)[upload.state]??'Private upload saved';
  if(render?.state==='ready')return 'Video ready';
  if(render?.state==='pending'||render?.state==='running')return 'Rendering';
  if(render?.state==='failed'||render?.state==='interrupted')return 'Render needs attention';
  if(job?.state==='rejected')return 'Rejected';
  if(t.state==='review')return t.candidate_ids.length?'Ready to review':'No clips selected';
  if(['interrupted','failed'].includes(t.state))return 'Draft needs attention';
  return ({pending:'Waiting to start',running:'Finding clips',cancelled:'Cancelled'} as Record<string,string>)[t.state]??t.state;
}
const message=(e:unknown)=>e instanceof Error?e.message:String(e);
const clock=(value:number)=>Math.floor(value/60)+':'+String(Math.floor(value%60)).padStart(2,'0');

export default function ChannelDesk({workspaceId,channels,onChannels,onYouTube,onPlanner}:{
  workspaceId:number;channels:Channel[];onChannels:()=>void;onYouTube:(channel:number)=>void;onPlanner:()=>void;
}){
  const [channelId,setChannel]=useState<number|null>(null);
  const channel=channels.find(c=>c.id===channelId)??channels[0];
  return <div className={styles.desk}>
    {!channel?<section className={styles.empty}><p className={styles.eyebrow}>Channel desk</p><h1>Your channel starts here.</h1><p>Create a channel before setting up recurring drafts.</p><button className={styles.primary} onClick={onChannels}>Add a channel</button></section>
      :<ChannelRun key={channel.id} workspaceId={workspaceId} channel={channel}
        selector={<label className={styles.switcher}>Channel<select value={channel.id} onChange={e=>setChannel(Number(e.target.value))}>{channels.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label>}
        onYouTube={()=>onYouTube(channel.id)} onPlanner={onPlanner}/>}
  </div>;
}

function ChannelRun({workspaceId,channel,selector,onYouTube,onPlanner}:{
  workspaceId:number;channel:Channel;selector:React.ReactNode;onYouTube:()=>void;onPlanner:()=>void;
}){
  const base='/workspaces/'+workspaceId+'/channels/'+channel.id;
  const [data,setData]=useState<Data|null>(null);
  const [loadError,setLoadError]=useState(''),[actionError,setActionError]=useState(''),[notice,setNotice]=useState('');
  const [tab,setTab]=useState<'queue'|'setup'>('queue');
  const [taskId,setTaskId]=useState<number|null>(null);
  const [busy,setBusy]=useState(false),[preview,setPreview]=useState(false),[upload,setUpload]=useState(false);
  const [filename,setFilename]=useState('');
  const [review,setReview]=useState<{id:number;content:Content;clips:Clip[]}|null>(null);
  const [clipIndex,setClipIndex]=useState(0);
  const reviewTarget=useRef<HTMLHeadingElement>(null);
  const setupTarget=useRef<HTMLHeadingElement>(null);
  const sequence=useRef(0);
  const reload=useCallback(async()=>{
    const sequenceId=++sequence.current;
    try{
      const [assets,tasks,jobs,renders,rule,youtube]=await Promise.all([
        api<Asset[]>(base+'/media/assets'),api<Task[]>(base+'/operator/tasks'),
        api<ProductionJob[]>('/workspaces/'+workspaceId+'/jobs'),api<Render[]>(base+'/media/render-tasks'),
        api<Rule|null>(base+'/operator/recurring'),api<YouTube>(base+'/youtube').catch(()=>null)
      ]);
      const uploads=youtube?.upload_authorized ? await api<Upload[]>(base+'/youtube/uploads').catch(()=>[]) : [];
      if(sequence.current===sequenceId){setData({assets,tasks,jobs,renders,rule,youtube,uploads});setLoadError('');}
    }catch(e){if(sequence.current===sequenceId)setLoadError(message(e));}
  },[base,workspaceId]);
  useEffect(()=>{
    let active=true;
    let timer:ReturnType<typeof setTimeout>;
    async function tick(){await reload();if(active)timer=setTimeout(tick,4000);}
    void tick();
    return()=>{active=false;sequence.current++;clearTimeout(timer);};
  },[reload]);
  const tasks=(data?.tasks??[]).filter(t=>t.state!=='cancelled');
  const jobFor=(t:Task)=>data?.jobs.find(j=>j.id===t.job_id && j.channel_id===channel.id);
  const renderFor=(t:Task)=>data?.renders.find(r=>r.job_id===t.job_id);
  const uploadFor=(t:Task)=>data?.uploads.find(u=>u.job_id===t.job_id);
  const labelFor=(t:Task)=>phase(t,renderFor(t),jobFor(t),uploadFor(t));
  const waiting=tasks.filter(t=>labelFor(t)==='Ready to review'&&jobFor(t)?.state==='ready_for_review');
  const current=tasks.find(t=>t.id===taskId)??waiting[0]??tasks.find(t=>labelFor(t).includes('attention'))??tasks[0];
  const job=current?jobFor(current):undefined;
  const render=current?renderFor(current):undefined;
  const transfer=current?uploadFor(current):undefined;
  const label=current?labelFor(current):'No runs yet';
  const displayNotice=notice.startsWith('Render queued') && render?.state==='ready'
    ? 'Video ready. Preview it before uploading.'
    : notice.startsWith('Render queued') && label==='Render needs attention' ? '' : notice;
  const opened=review?.id===current?.id?review:null;
  const currentClip=opened?.clips[clipIndex];
  const rule=data?.rule;
  const overdue=rule?.enabled && Date.parse(rule.next_due)+120000<Date.now();
  const ruleState=!rule?'Not configured':!rule.enabled?'Paused':rule.state==='needs_footage'?'Needs unused footage':
    rule.state==='youtube_unavailable'?'YouTube lookup unavailable':overdue?'Waiting for local worker':'Schedule active';

  function editSetup(){
    setTab('setup');setActionError('');setNotice('');
    requestAnimationFrame(()=>setupTarget.current?.focus());
  }
  function choose(id:number){setTaskId(id);setReview(null);setPreview(false);setUpload(false);setActionError('');setNotice('');}
  async function inspect(focus=true){
    if(!current?.job_id)return;
    setBusy(true);setActionError('');
    try{
      const [content,clips]=await Promise.all([
        api<Content>('/workspaces/'+workspaceId+'/jobs/'+current.job_id+'/content'),
        current.asset_id ? api<Clip[]>(base+'/media/assets/'+current.asset_id+'/candidates') : Promise.resolve([])
      ]);
      const selected=current.candidate_ids.flatMap(id=>clips.find(c=>c.id===id)??[]);
      if(selected.length!==current.candidate_ids.length)throw new Error('The saved clip selection changed. Choose clips again in Media Studio.');
      setReview({id:current.id,content,clips:selected});setClipIndex(0);setTaskId(current.id);
      if(focus)requestAnimationFrame(()=>reviewTarget.current?.focus());
    }catch(e){setActionError(message(e));}finally{setBusy(false);}
  }
  async function mutate(path:string,success:string,body:unknown={}){
    setBusy(true);setActionError('');setNotice('');
    try{
      await api(base+path,{method:'POST',body:JSON.stringify(body)});
      setNotice(success);await reload();return true;
    }catch(e){setActionError(message(e));return false;}finally{setBusy(false);}
  }
  async function register(e:FormEvent){
    e.preventDefault();
    if(await mutate('/media/import','Recording added. Select it in the schedule below.',{filename:filename.trim()}))setFilename('');
  }
  return <>
    <header className={styles.heading}><div>
      <p className={styles.eyebrow}>Autopilot Studio / Channel desk</p><h1>{channel.name}<span>.</span></h1>
      <p>{channel.niche} <span aria-hidden="true">/</span> {channel.language}</p>
    </div>{selector}</header>
    <div className={styles.navigation} aria-label="Channel views">
      <button aria-pressed={tab==='queue'} onClick={()=>{setTab('queue');setNotice('');setActionError('');}}>Run desk</button>
      <button aria-pressed={tab==='setup'} onClick={editSetup}>Schedule setup</button>
      <button className={styles.manual} onClick={onPlanner}>Manual planner</button>
    </div>
    {!data&&!loadError&&<p role="status" className={styles.feedback}>Loading channel activity…</p>}
    {loadError&&<div className={styles.feedback} role="alert">Could not refresh channel activity. <button className={styles.secondary} onClick={()=>void reload()}>Try again</button></div>}
    {actionError&&<p className={styles.feedback} role="alert">{actionError}</p>}
    {displayNotice&&<p className={styles.feedback} role="status">{displayNotice}</p>}
    {data&&tab==='setup'&&<section className={styles.setup} aria-labelledby="desk-setup">
      <div className={styles.setupIntro}><p className={styles.eyebrow}>Setup / {channel.name}</p><h2 id="desk-setup" tabIndex={-1} ref={setupTarget}>Give Autopilot its brief.</h2>
      <p>Add recordings you can publish, then choose what to make and how often. The local worker takes it from there; nothing goes to YouTube without a separate approval.</p>
      <form onSubmit={register} className={styles.importForm}>
        <label>Recording filename<input required maxLength={255} placeholder="match-highlights.mp4" value={filename} onChange={e=>setFilename(e.target.value)}/></label>
        <p>Put the video in <code>media/raw</code> first. Enter the filename, not the full path.</p>
        <button className={styles.secondary} disabled={busy}>Register recording</button>
      </form>
      </div>
      <RecurringProduction base={base} assets={data.assets} onChanged={running=>{void reload();if(running){setTab('queue');setNotice('Schedule saved. New drafts will appear here.');}}} />
    </section>}
    {data&&tab==='queue'&&<div className={styles.grid}>
      <div className={styles.work}>
        <section className={styles.story} aria-labelledby="desk-action">
          <div className={styles.storyTop}><p className={styles.eyebrow}>{current?'Run / '+String(current.id).padStart(2,'0'):'Up next'}</p><span className={styles.flag}>{label}</span></div>
          <h2 id="desk-action">{current?.topic??(rule?.enabled?'Waiting for the first run.':'Start with a schedule.')}</h2>
          {!current&&<p>{rule?.enabled?'The worker will prepare a draft when it runs. The app stays local.':'Pick a topic and a set of recordings once. Autopilot will prepare drafts on the schedule you set.'}</p>}
          {current&&<p>{current.format==='short'?'Short':'Long-form'} · {current.candidate_ids.length} suggested {current.candidate_ids.length===1?'clip':'clips'}{current.asset_id&&data.assets.find(a=>a.id===current.asset_id)?' · '+data.assets.find(a=>a.id===current.asset_id)?.filename:''}</p>}
          {current&&<ol className={styles.steps} aria-label="Production stages">
            <li data-done={!!job}>{job?"✓":"01"} <span>Prepare</span></li><li data-done={job?.state==='approved'}>{job?.state==='approved'?"✓":"02"} <span>Review</span></li>
            <li data-done={render?.state==='ready'}>{render?.state==='ready'?"✓":"03"} <span>Render</span></li><li data-done={transfer?.state==='uploaded'}>{transfer?.state==='uploaded'?"✓":"04"} <span>Private upload</span></li>
          </ol>}
          {current?.error&&<p className={styles.storyError}>{current.error}</p>}
          {render?.error&&<p className={styles.storyError}>{render.error}</p>}
          <div className={styles.actions}>
            {!current&&!rule?.enabled&&<button className={styles.primary} onClick={editSetup}>Set up recurring drafts</button>}
            {current&&label==='Ready to review'&&!opened&&<button className={styles.primary} disabled={busy} onClick={()=>void inspect()}>Open review</button>}
            {current&&label==='Draft needs attention'&&<button className={styles.primary} disabled={busy} onClick={()=>void mutate('/operator/tasks/'+current.id+'/retry','Draft queued to try again.')}>Retry draft</button>}
            {current&&current.job_id&&label==='Render needs attention'&&<button className={styles.primary} disabled={busy} onClick={()=>void mutate('/media/render-tasks/'+current.job_id+'/retry','Render queued to try again.')}>Retry render</button>}
            {current&&render?.state==='ready'&&<button className={styles.primary} onClick={()=>setPreview(v=>!v)}>{preview?'Hide video':'Preview video'}</button>}
            {current&&render?.state==='ready'&&!transfer&&<button className={styles.inverse} onClick={()=>data.youtube?.upload_authorized&&data.youtube.channel?setUpload(v=>!v):onYouTube()}>{data.youtube?.upload_authorized?'Prepare private upload':'Set up YouTube upload'}</button>}
            {transfer&&<button className={styles.inverse} onClick={onYouTube}>Manage in YouTube accounts</button>}
            {label==='No clips selected'&&<button className={styles.inverse} onClick={onPlanner}>Open manual planner</button>}
          </div>
          {current&&preview&&render?.state==='ready'&&<video className={styles.video} controls preload="metadata" aria-label="Finished export" src={'/api/v1'+base+'/media/exports/'+current.job_id+'/preview'}/>}
        </section>
        {current&&opened&&label==='Ready to review'&&<section className={styles.review} aria-labelledby="desk-review">
          <p className={styles.eyebrow}>Review / Draft only</p><h2 ref={reviewTarget} tabIndex={-1} id="desk-review">Check the selected cuts.</h2>
          <p>{opened.content.result.hook}</p>
          {currentClip&&current.asset_id&&<video key={currentClip.id} className={styles.video} controls preload="metadata" aria-label={'Suggested cut '+(clipIndex+1)} src={'/api/v1'+base+'/media/assets/'+current.asset_id+'/preview#t='+currentClip.start_seconds+','+(currentClip.start_seconds+currentClip.duration_seconds)} />}
          <ol className={styles.clips} aria-label="Suggested cuts in playback order">{opened.clips.map((clip,i)=><li key={clip.id}><button aria-pressed={clipIndex===i} className={styles.secondary} onClick={()=>setClipIndex(i)}>Cut {i+1} · {clock(clip.start_seconds)}–{clock(clip.start_seconds+clip.duration_seconds)}</button></li>)}</ol>
          {current.reference&&<p><a href={'https://www.youtube.com/watch?v='+current.reference.video_id} target="_blank" rel="noreferrer">Open YouTube reference</a> (not source footage)</p>}
          <details><summary>Read or edit the draft</summary><pre>{opened.content.result.script}</pre><p>{opened.content.result.research_needed.join(' · ')}</p>
            <DraftContentEditor key={opened.content.draft_id} base={base+'/ai'} draftId={opened.content.draft_id} initial={opened.content.result} onSaved={()=>void inspect(false)}/></details>
          <p>Approval starts a local render only. It does not upload or publish the video.</p>
          <button className={styles.primary} disabled={busy} onClick={()=>void mutate('/operator/tasks/'+current.id+'/'+(job?.state==='approved'?'render':'approve-and-render'),'Render queued. This screen will update when it’s finished.')}>{job?.state==='approved'?'Render approved cuts':'Approve & render'}</button>
        </section>}
        {current&&upload&&render?.state==='ready'&&data.youtube?.upload_authorized&&data.youtube.channel&&<section className={styles.review}>
          <PrivateUploadPanel key={current.id} workspaceId={workspaceId} channelId={channel.id} remoteId={data.youtube.channel.id} remoteTitle={data.youtube.channel.title} initialJob={current.job_id??undefined} initialTitle={current.topic.slice(0,100)} />
        </section>}
        {!!tasks.length&&<section className={styles.queue} aria-labelledby="desk-queue"><div className={styles.queueHeading}><h2 id="desk-queue">Recent runs</h2><span>{waiting.length} waiting for review</span></div>
          <ul>{tasks.slice(0,10).map(t=><li key={t.id}><button disabled={busy} aria-pressed={current?.id===t.id} onClick={()=>choose(t.id)}>
            <span className={styles.mono}>{String(t.id).padStart(2,'0')}</span><strong>{t.topic}</strong><span>{labelFor(t)}</span><span aria-hidden="true">›</span>
          </button></li>)}</ul></section>}
      </div>
      <aside className={styles.rail} aria-label="Schedule and permissions">
        <section><p className={styles.eyebrow}>Schedule</p><h2>{ruleState}</h2>
          {rule&&<p>{rule.topic} · Every {rule.every_days} {rule.every_days===1?'day':'days'}{rule.enabled&&!overdue?' · Next check '+new Date(rule.next_due).toLocaleString(undefined,{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}):''}</p>}
          {overdue&&<p>Make sure the local worker is running. The time shown is when work becomes due, not a publish time.</p>}
          {!rule&&<p>No recurring jobs will start until you set a schedule.</p>}
          <button className={styles.secondary} onClick={editSetup}>{rule?'Manage schedule':'Open setup'}</button>
        </section>
        <section><p className={styles.eyebrow}>YouTube access</p><h2>{data.youtube?.connected?'Channel linked':data.youtube?'Not connected':'Status unavailable'}</h2>
          <dl><div><dt>Private upload</dt><dd>{data.youtube===null?'Unknown':data.youtube.upload_authorized?'Authorized':'Not authorized'}</dd></div>
          <div><dt>Analytics</dt><dd>{data.youtube===null?'Unknown':data.youtube.analytics_authorized?'Authorized':'Not authorized'}</dd></div>
          <div><dt>Auto-publish</dt><dd>Off</dd></div></dl>
          <button className={styles.secondary} onClick={onYouTube}>Manage access</button>
        </section>
      </aside>
    </div>}
  </>;
}
