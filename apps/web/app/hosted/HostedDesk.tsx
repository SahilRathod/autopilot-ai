'use client';

import {type FormEvent,useEffect,useState} from 'react';
import {getApps,initializeApp,type FirebaseOptions} from 'firebase/app';
import {getAuth,GoogleAuthProvider,onAuthStateChanged,signInWithPopup,signOut,type Auth,type User} from 'firebase/auth';

type Run={id:string;filename:string;state:string;error?:string|null;upload?:{url:string;fields:Record<string,string>}};
const stateLabels:Record<string,string>={awaiting_upload:'Waiting for recording',queued:'Queued',running:'Rendering',ready:'Ready to review',failed:'Needs attention'};
const limit=32*1024*1024;
function explain(e:unknown){return e instanceof Error?e.message:'Something went wrong';}

export default function HostedDesk({config}:{config:FirebaseOptions|null}){
  const [auth,setAuth]=useState<Auth|null>(null);
  const [user,setUser]=useState<User|null>(null);
  const [checking,setChecking]=useState(true);
  const [runs,setRuns]=useState<Run[]>([]);
  const [file,setFile]=useState<File|null>(null),[rights,setRights]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[pollError,setPollError]=useState('');
  const [intakeId,setIntakeId]=useState(''),[preview,setPreview]=useState<{id:string;url:string}|null>(null);

  useEffect(()=>{
    if(!config){setChecking(false);return;}
    const app=getApps().find(x=>x.name==='autopilot-hosted')??initializeApp(config,'autopilot-hosted');
    const state=getAuth(app);
    setAuth(state);
    return onAuthStateChanged(state,next=>{setUser(next);setChecking(false);setRuns([]);setPreview(null);setPollError('');});
  },[config]);

  async function call<T>(who:User,path:string,options?:RequestInit){
    const response=await fetch('/api/hosted'+path,{
      ...options,cache:'no-store',
      headers:{Authorization:'Bearer '+await who.getIdToken(),'Content-Type':'application/json'},
    });
    const value=await response.json();
    if(!response.ok)throw new Error(typeof value.detail==='string'?value.detail:'The request could not be completed.');
    return value as T;
  }
  useEffect(()=>{
    if(!user)return;
    const who=user;
    let active=true, timer:ReturnType<typeof setTimeout>;
    async function poll(){
      try{const recent=await call<Run[]>(who,'/runs');if(active){setRuns(recent);setPollError('');}}
      catch(e){if(active)setPollError(explain(e));}
      finally{if(active)timer=setTimeout(poll,6000);}
    }
    void poll();
    return()=>{active=false;clearTimeout(timer);};
  },[user]);

  async function create(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!user||!file||!rights||busy)return;
    if(!file.name.toLowerCase().endsWith('.mp4')||file.size===0||file.size>limit){
      setError('Choose an MP4 up to 32 MiB.');return;
    }
    setBusy(true);setError('');
    const id=intakeId||crypto.randomUUID();
    setIntakeId(id);
    try{
      const run=await call<Run>(user,'/runs',{method:'POST',body:JSON.stringify({
        id,filename:file.name,own_and_can_publish:true
      })});
      let final=run;
      if(run.upload){
        const form=new FormData();
        for(const [field,value] of Object.entries(run.upload.fields))form.append(field,value);
        form.append('file',file);
        const upload=await fetch(run.upload.url,{method:'POST',body:form,credentials:'omit'});
        if(!upload.ok)throw new Error('Storage did not accept the recording. Try again.');
        final=await call<Run>(user,'/runs/'+run.id+'/finalize',{method:'POST'});
      }
      setRuns(items=>[final,...items.filter(x=>x.id!==final.id)]);
      setFile(null);setRights(false);setIntakeId('');
      (e.currentTarget??document.querySelector<HTMLFormElement>('#pilot-intake'))?.reset();
    }catch(e){setError(explain(e));}finally{setBusy(false);}
  }

  async function checkUpload(run:Run){
    if(!user||busy)return;
    setBusy(true);setError('');
    try{
      const final=await call<Run>(user,'/runs/'+run.id+'/finalize',{method:'POST'});
      setRuns(items=>items.map(item=>item.id===final.id?final:item));
    }catch(e){setError(explain(e));}finally{setBusy(false);}
  }

  async function show(run:Run){
    if(!user)return;
    setError('');
    try{
      const data=await call<{url:string}>(user,'/runs/'+run.id+'/preview');
      setPreview({id:run.id,url:data.url});
    }catch(e){setError(explain(e));}
  }

  return <main className="content">
    <div className="page-heading"><div><span className="eyebrow">AUTOPILOT / PRIVATE PILOT</span><h1>Hosted render desk</h1>
      <p>Upload one recording you own. A background worker prepares a vertical preview. Nothing is sent to YouTube.</p></div>
      {user&&auth&&<button className="button outline" onClick={()=>void signOut(auth)}>Sign out</button>}</div>
    {!config?<p className="notice">Hosted staging is not configured. The local app is unchanged.</p>
      :checking?<p role="status">Checking sign-in…</p>
      :!user?<button className="button primary" disabled={!auth||busy} onClick={async()=>{
        if(!auth||busy)return;setBusy(true);setError('');
        try{await signInWithPopup(auth,new GoogleAuthProvider());}catch(e){setError(explain(e));}finally{setBusy(false);}
      }}>Sign in with Google</button>:<>
        {pollError&&<p role="alert" className="notice danger">{pollError}</p>}
        <section className="panel">
          <h2>Add owned footage</h2>
          <form className="stack-form" id="pilot-intake" onSubmit={create}>
            <label>MP4 recording (maximum 32 MiB)<input required type="file" accept=".mp4,video/mp4" disabled={busy}
              onChange={e=>{setFile(e.target.files?.[0]??null);setRights(false);setIntakeId('');}}/></label>
            <label><span><input type="checkbox" checked={rights} disabled={busy}
              onChange={e=>setRights(e.target.checked)}/> I own this recording and hold rights to edit and publish its audio and video.</span></label>
            <button className="button primary" disabled={busy||!file||!rights}>{busy?'Sending recording…':'Upload and queue draft'}</button>
          </form>
        </section>
        <section className="panel">
          <h2>Drafts</h2>
          {!runs.length&&<p>No runs yet.</p>}
          {runs.map(run=><article key={run.id} className="panel">
            <h3 style={{overflowWrap:'anywhere'}}>{run.filename}</h3>
            <p role="status">{stateLabels[run.state]??run.state}</p>
            {run.error&&<p>{run.error}</p>}
            {run.state==='awaiting_upload'&&<button className="button outline" disabled={busy} onClick={()=>void checkUpload(run)}>Check upload and queue</button>}
            {run.state==='ready'&&<button className="button outline" onClick={()=>void show(run)}>{preview?.id===run.id?'Refresh preview link':'Open preview'}</button>}
            {preview?.id===run.id&&<video key={preview.url} controls preload="metadata" className="planner-video" src={preview.url}/>}
          </article>)}
        </section>
      </>}
    {error&&<p role="alert" className="notice danger">{error}</p>}
  </main>;
}
