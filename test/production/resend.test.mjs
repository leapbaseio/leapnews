import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFile, readdir, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Webhook } from 'standardwebhooks';

const require = createRequire(import.meta.url);
const { unstable_splitSqlQuery } = require('wrangler');
const { Miniflare, convertV4MiniflareOptions, Response: WorkerResponse } = createRequire(require.resolve('wrangler'))('miniflare');

test('production Worker verifies domains, dispatches via cron and handles authenticated provider events', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'opennewsletter-resend-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  execFileSync(process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'),'deploy','--env','production','--dry-run','--outdir',dir],{
    stdio:'pipe',env:{...process.env,CI:'1',WRANGLER_SEND_METRICS:'false'}
  });
  // Invoke exactly the deployed cron export. This test-only entry is outside the shipped Worker.
  const entry = join(dir,'test-entry.mjs');
  await writeFile(entry,`import app from './index.js'; export default {async fetch(request,env,ctx){
    if(new URL(request.url).pathname==='/test-cron'){await app.scheduled({},env,ctx);return Response.json({ok:true})}
    return app.fetch(request,env,ctx)
  }}`);
  const captured = new Map();
  const attempts = [];
  const secret = 'whsec_'+randomBytes(32).toString('base64');
  const origin = 'https://newsletter.example.org';
  const mf = new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:0,cf:false,workers:[{name:'app',modules:[
      {type:'ESModule',path:entry,contents:await readFile(entry,'utf8')},
      {type:'ESModule',path:join(dir,'index.js'),contents:await readFile(join(dir,'index.js'),'utf8')}
    ],modulesRoot:dir,
    compatibilityDate:'2026-06-01',compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],r2Buckets:['IMAGES'],
    bindings:{MAIL_MODE:'resend',PUBLIC_ORIGIN:origin,OPERATOR_PASSWORD:'fixture-password',RESEND_API_KEY:'fixture-only',RESEND_WEBHOOK_SECRET:secret},
    outboundService:async req => {
      const url = new URL(req.url);
      if(url.hostname === 'cloudflare-dns.com') return WorkerResponse.json({Status:0,Answer:[{type:16,data:'"v=DMARC1; p=reject"'}]});
      assert.equal(url.origin,'https://api.resend.com');
      assert.equal(req.headers.get('Authorization'),'Bearer fixture-only');
      assert.match(req.headers.get('User-Agent'),/^OpenNewsletter\//);
      if(url.pathname==='/domains') return WorkerResponse.json({data:[{id:'domain-id',name:'example.org',status:'verified'}]});
      if(url.pathname==='/domains/domain-id') return WorkerResponse.json({records:[{record:'DKIM',status:'verified'}],click_tracking:true});
      assert.equal(url.pathname,'/emails');
      const body=await req.json(), key=req.headers.get('Idempotency-Key');
      assert.ok(key);
      attempts.push({ body,key });
      let message=captured.get(key);
      if(message) assert.deepEqual(body,message.body);
      else {message={body,id:randomUUID()};captured.set(key,message);}
      if(body.tags?.length && body.subject==='Ambiguous handoff' && attempts.filter(a=>a.key===key).length===1) return WorkerResponse.json({name:'server_error'},{status:503});
      return WorkerResponse.json({id:message.id});
    }
  }]}));
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('DB');
  for(const name of (await readdir('migrations')).filter(n=>n.endsWith('.sql')).sort()) {
    const sql=await readFile(join('migrations',name),'utf8');
    await db.batch(unstable_splitSqlQuery(sql).map(s=>db.prepare(s)));
  }
  const auth='Basic '+Buffer.from('operator:fixture-password').toString('base64');
  const post=(path,input,method='POST',headers={})=>mf.dispatchFetch(origin+path,{
    method,headers:{authorization:auth,'content-type':'application/json',...headers},
    ...(input===undefined ? {} : {body:JSON.stringify(input)})});
  const read=async (path,input,method=input===undefined?'GET':'POST')=>{
    const r=await post(path,input,method);const json=await r.json();assert.ok(r.ok,path+' '+JSON.stringify(json));return json;
  };
  const cron=()=>read('/test-cron', {});
  assert.equal((await mf.dispatchFetch(origin+'/api/issues')).status,401);
  assert.equal((await post('/api/lab/tick',{minutes:1440})).status,404);
  const settings=await read('/api/settings',{publication:'Production fixture',senderName:'Newsroom',senderEmail:'letters@example.org'},'PATCH');
  assert.equal(settings.mailMode,'resend');
  const list=await read('/api/audiences',{name:'Resend verification'});
  const reader='test-reader@example.net';
  const subscribe=await mf.dispatchFetch(origin+'/api/subscribe',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({audience_id:list.id,email:reader})});
  assert.equal(subscribe.status,200);
  const confirmation=[...captured.values()].find(c=>c.body.subject.startsWith('Confirm'));
  assert.ok(confirmation,JSON.stringify({mail:await db.prepare('SELECT result, provider_attempts, provider_due_at FROM mailbox').all(),status:await db.prepare('SELECT status,confirmation_error FROM members').all(),calls:attempts.length}));
  assert.deepEqual(confirmation.body.to,[reader]);
  assert.match(confirmation.body.headers['List-Unsubscribe'],/https:\/\/newsletter\.example\.org\/unsubscribe\//);
  const link=confirmation.body.html.match(/href="([^"]+\/confirm\/[^"]+)"/)[1];
  assert.equal(new URL(link).origin,origin);
  assert.ok((await mf.dispatchFetch(link,{method:'POST',body:new URLSearchParams()})).ok);
  const issue=await read('/api/issues',{audienceId:list.id,subject:'Ambiguous handoff'});
  await read('/api/issues/'+issue.id,{revision:issue.revision,subject:'Ambiguous handoff',content:{title:'Report',eyebrow:'',deck:'',blocks:[{id:'b',kind:'text',text:'Hello {{email}}'}]}},'PATCH');
  const path='/api/issues/'+issue.id;
  const preflight=await read(path+'/preflight');
  assert.equal(preflight.eligible,1);
  assert.ok(preflight.checks.some(c=>c.label==='DMARC' && c.status==='pass'));
  assert.ok(preflight.checks.some(c=>c.label==='DKIM' && c.status==='pass'));
  await read(path+'/test',{email:'test-copy@example.net'});
  assert.ok([...captured.values()].some(c=>c.body.to[0]==='test-copy@example.net'));
  const at=new Date(Date.now()+60000).toISOString();
  await read(path+'/schedule',{at});
  await cron();
  assert.equal((await read(path)).status,'scheduled');
  // Move only this booking to the past, then let the exported wall-clock cron select its readers.
  const past=new Date(Date.now()-60000).toISOString();
  await db.batch([db.prepare('UPDATE issues SET scheduled_at=? WHERE id=?').bind(past,issue.id),
    db.prepare('UPDATE issue_schedules SET at=? WHERE issue_id=?').bind(past,issue.id),
    db.prepare("UPDATE delivery_jobs SET due_at=? WHERE kind='schedule' AND ref=?").bind(past,issue.id)]);
  await cron();
  const sent=[...captured.values()].find(c=>c.body.subject==='Ambiguous handoff' && c.body.to[0]===reader);
  assert.ok(sent);
  const report=()=>read(path+'/report');
  assert.equal((await report()).recipients[0].status,'uncertain');
  const delivery=sent.body.tags.find(t=>t.name==='delivery').value;
  const eventId='msg_'+randomUUID(); const time=new Date();
  const event={type:'email.bounced',created_at:time.toISOString(),data:{email_id:sent.id,to:[reader],tags:{delivery},bounce:{type:'Permanent'}}};
  const raw=JSON.stringify(event);
  const headers={'svix-id':eventId,'svix-timestamp':Math.floor(time.getTime()/1000).toString(),'svix-signature':new Webhook(secret).sign(eventId,time,raw)};
  assert.equal((await post('/api/resend/webhook',event,'POST',{'svix-id':eventId})).status,401);
  for(let n=0;n<2;n++)assert.ok((await post('/api/resend/webhook',event,'POST',headers)).ok);
  await cron();
  const facts=await report();
  assert.equal(facts.counts.bounced,1);
  assert.equal(facts.recipients[0].providerId,sent.id);
  assert.equal((await read('/api/audiences/'+list.id+'/members'))[0].status,'bounced');
  assert.equal(attempts.filter(a=>a.body.tags?.some(t=>t.value===delivery)).length,1);
  assert.equal((await read(path+'/preflight')).eligible,0);

  const retryAudience = await read('/api/audiences', { name: 'Resend retry and withdrawal' });
  const retryReader = 'retry-reader@example.net';
  const optedOut = 'retry-optout@example.net';
  for (const email of [retryReader, optedOut]) {
    await read('/api/audiences/' + retryAudience.id + '/members', {
      email, status: 'subscribed', evidence: 'Consented at the fixture registration desk.',
    });
  }
  const retryIssue = await read('/api/issues', { audienceId: retryAudience.id, subject: 'Ambiguous handoff' });
  const retryPath = '/api/issues/' + retryIssue.id;
  const approved = await read(retryPath, { revision: retryIssue.revision, content: {
    title: 'Frozen approved report', eyebrow: '', deck: '',
    blocks: [{ id: 'retry-body', kind: 'text', text: 'The approved body remains fixed.' }],
  } }, 'PATCH');
  await read(retryPath + '/send', {});
  await cron();
  const pending = (await read(retryPath + '/report')).recipients;
  assert.deepEqual(pending.map(row => row.status), ['uncertain', 'uncertain']);
  const firstAttemptFor = email => attempts.find(attempt => attempt.body.to[0] === email);
  const expected = firstAttemptFor(retryReader);
  const withdrawn = firstAttemptFor(optedOut);
  const unsubscribe = withdrawn.body.headers['List-Unsubscribe'].match(/^<([^>]+)>$/)[1];
  assert.ok((await mf.dispatchFetch(unsubscribe, {
    method: 'POST', body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }),
  })).ok);
  await read(retryPath, { subject: 'Updated after approval', revision: (await read(retryPath)).revision,
    content: { ...approved.content, title: 'Changed title' },
  }, 'PATCH');
  await db.batch(pending.map(row => db.prepare('UPDATE delivery_jobs SET due_at=? WHERE id=?').bind(past, 'delivery-' + row.id)));
  await Promise.all([cron(), cron()]);
  const settled = (await read(retryPath + '/report')).recipients;
  assert.equal(settled.find(row => row.email === retryReader).status, 'accepted');
  assert.equal(settled.find(row => row.email === retryReader).providerId, captured.get(expected.key).id);
  assert.equal(settled.find(row => row.email === optedOut).status, 'uncertain');
  assert.deepEqual(attempts.filter(attempt => attempt.body.to[0] === retryReader), [expected, expected]);
  assert.deepEqual(attempts.filter(attempt => attempt.body.to[0] === optedOut), [withdrawn]);
  const optedIntent = settled.find(row => row.email === optedOut);
  assert.equal(await db.prepare('SELECT status FROM delivery_jobs WHERE id=?').bind('delivery-' + optedIntent.id).first('status'), 'done');
});
