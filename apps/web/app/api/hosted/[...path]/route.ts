import { GoogleAuth } from 'google-auth-library';

const auth = new GoogleAuth();
const permitted = /^(?:runs|runs\/[0-9a-f-]{36}\/(?:finalize|preview))$/;

async function forward(request: Request, context: {params: Promise<{path:string[]}>}) {
  const base=process.env.AP_HOSTED_API_URL;
  if(!base) return Response.json({detail:'Hosted API is not configured.'},{status:503});
  const path=(await context.params).path.join('/');
  if(!permitted.test(path) || (request.method==='GET' && path.endsWith('/finalize'))
      || (request.method==='POST' && path.endsWith('/preview'))) return new Response(null,{status:404});
  const user=request.headers.get('authorization');
  if(!user?.startsWith('Bearer ')) return Response.json({detail:'Sign into the pilot.'},{status:401});
  try {
    const origin=new URL(base);
    if(origin.protocol!=='https:' || !origin.hostname.endsWith('.run.app') ||
       origin.pathname!=='/' || origin.search || origin.hash || origin.username || origin.password) {
      throw new Error('Invalid hosted API origin');
    }
    let body: ArrayBuffer|undefined;
    if(request.method==='POST'){
      const reader=request.body?.getReader();
      if(reader){
        const bytes=new Uint8Array(1536);
        let size=0;
        for(;;){
          const {done,value}=await reader.read();
          if(done)break;
          if(size+value.length>bytes.length){
            await reader.cancel();
            return Response.json({detail:'Request is too large.'},{status:413});
          }
          bytes.set(value,size);size+=value.length;
        }
        body=bytes.slice(0,size).buffer;
      }
    }
    const client=await auth.getIdTokenClient(origin.origin);
    const serviceToken=await client.idTokenProvider.fetchIdToken(origin.origin);
    const upstream=await fetch(new URL('/'+path,origin),{
      method:request.method,body,cache:'no-store',redirect:'error',
      headers:{Authorization:user,'X-Serverless-Authorization':'Bearer '+serviceToken,
               'Content-Type':'application/json'},
      signal:AbortSignal.timeout(15000),
    });
    return new Response(upstream.body,{
      status:upstream.status,
      headers:{'Content-Type':'application/json','Cache-Control':'private, no-store'},
    });
  } catch {
    return Response.json({detail:'Hosted API could not be reached.'},{status:502});
  }
}

export const GET=forward;
export const POST=forward;
