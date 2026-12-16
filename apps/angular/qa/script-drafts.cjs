const a=require('node:assert/strict');
const {readFields, hasRequiredPlaceholder, sameFields, scriptsClient}=require('../src/app/script-drafts.component.state.ts');
const input={title:' New title ',hook:' Opening ',outlineText:' First\n\n Second ',script:' Narration text '};
const fields={title:'New title',hook:'Opening',outline:['First','Second'],script:'Narration text'};
a.deepEqual(readFields(input),fields);
a.equal(readFields({...input,outlineText:Array.from({length:13},()=> 'One').join('\n')}),null);
a.equal(readFields({...input,outlineText:'x'.repeat(351)}),null);
a.equal(readFields({...input,title:' '}),null);
a.equal(readFields({...input,script:'x'.repeat(12001)}),null);
a.equal(hasRequiredPlaceholder({...fields,script:'Replace [Required: two examples]'}),true);
a.equal(hasRequiredPlaceholder({...fields,outline:['[required: add an example]']}),true);
a.equal(hasRequiredPlaceholder(fields),false);
a.equal(sameFields(fields,{...fields,outline:[...fields.outline]}),true);
a.equal(sameFields(fields,{...fields,outline:['Second','First']}),false);
(async()=>{
  const calls=[];
  const api=scriptsClient(async(path,options)=>{
    calls.push([path,options.method,options.body?JSON.parse(options.body):null]);
    if(path.endsWith('/approve'))return new Response(JSON.stringify({detail:'Edit conflict'}),{status:409});
    return new Response('[]');
  });
  await api.list(7,9);
  await api.get(7,9,4);
  await api.create(7,9,{request_id:'uuid',topic:'Rally lines',format:'short'});
  await api.save(7,9,4,8,fields);
  await a.rejects(api.approve(7,9,4,8),error=>error.status===409 && error.message==='Edit conflict');
  const path='/api/v1/workspaces/7/channels/9/studio/scripts/drafts';
  a.deepEqual(calls,[[path+'?limit=20','GET',null],[path+'/4','GET',null],[path,'POST',{request_id:'uuid',topic:'Rally lines',format:'short'}],
  [path+'/4/save','POST',{expected_revision:8,...fields}],[path+'/4/approve','POST',{expected_revision:8,approved:true}]]);
  console.log('PASS: editable script values, required placeholders, exact saved revisions, and loopback-only request contract.');
})().catch(e=>{console.error(e);process.exitCode=1});
