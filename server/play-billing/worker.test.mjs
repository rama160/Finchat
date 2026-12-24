import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluatePurchase,verifyPurchase,handle,hash,Quota,PLANS} from './worker.mjs';
const now=Date.now(), future=new Date(now+86400000).toISOString();
const purchase=(patch={})=>({subscriptionState:'SUBSCRIPTION_STATE_ACTIVE',externalAccountIdentifiers:{obfuscatedExternalAccountId:'account'},startTime:new Date(now-86400000).toISOString(),acknowledgementState:'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',lineItems:[{productId:'finchat_pro_monthly',offerDetails:{basePlanId:'monthly-auto'},autoRenewingPlan:{autoRenewEnabled:true},expiryTime:future}],...patch});
for(const state of ['SUBSCRIPTION_STATE_ACTIVE','SUBSCRIPTION_STATE_IN_GRACE_PERIOD','SUBSCRIPTION_STATE_CANCELED']) test('allows paid access until expiry: '+state,()=>assert.equal(evaluatePurchase(purchase({subscriptionState:state}),'account',now).tier,'pro'));
for(const state of ['SUBSCRIPTION_STATE_EXPIRED','SUBSCRIPTION_STATE_ON_HOLD','SUBSCRIPTION_STATE_PAUSED','SUBSCRIPTION_STATE_PENDING']) test('denies '+state,()=>assert.throws(()=>evaluatePurchase(purchase({subscriptionState:state}),'account',now)));
test('rejects wrong account, product, base plan, expired entitlement',()=> {
  assert.throws(()=>evaluatePurchase(purchase(),'other',now));
  for(const patch of [{productId:'attacker'},{offerDetails:{basePlanId:'invalid'}},{expiryTime:new Date(now-1).toISOString()},{autoRenewingPlan:undefined}]) assert.throws(()=>evaluatePurchase(purchase({lineItems:[{...purchase().lineItems[0],...patch}]}),'account',now));
});
test('exact base plan IDs for all products; prepaid and wrong IDs denied',()=>{
  for(const [id,expected] of Object.entries({finchat_plus_monthly:'monthly',finchat_plus_yearly:'yearly',finchat_pro_monthly:'monthly-auto',finchat_pro_yearly:'yearly',finchat_max_monthly:'monthly',finchat_max_yearly:'yearly'})) {
    const line={...purchase().lineItems[0],productId:id,offerDetails:{basePlanId:expected}};
    assert.equal(evaluatePurchase(purchase({lineItems:[line]}),'account',now).basePlan,expected);
    assert.throws(()=>evaluatePurchase(purchase({lineItems:[{...line,offerDetails:{basePlanId:expected==='monthly-auto'?'monthly':'monthly-auto'}}]}),'account',now));
    assert.throws(()=>evaluatePurchase(purchase({lineItems:[{...line,autoRenewingPlan:undefined,prepaidPlan:{}}]}),'account',now));
  }
});
test('four-tier catalog has explicit AI limits',()=>assert.deepEqual(Object.values(PLANS).map(x=>x.limit),[50,50,200,200,500,500]));
const keys=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const jwk=await crypto.subtle.exportKey('jwk',keys.publicKey); jwk.kid='test-key';
const privateKey=Buffer.from(await crypto.subtle.exportKey('pkcs8',keys.privateKey)).toString('base64');
const env={GOOGLE_CLIENT_ID:'client',PLAY_SERVICE_ACCOUNT_EMAIL:'service@example.invalid',PLAY_SERVICE_ACCOUNT_PRIVATE_KEY:'-----BEGIN PRIVATE KEY-----\n'+privateKey+'\n-----END PRIVATE KEY-----'};
const account=await hash('subject');
async function jwt(patch={}) {
  const head=Buffer.from(JSON.stringify({alg:'RS256',kid:'test-key'})).toString('base64url');
  const claims=Buffer.from(JSON.stringify({iss:'https://accounts.google.com',aud:'client',sub:'subject',iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+3600,...patch})).toString('base64url');
  const sig=Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,Buffer.from(head+'.'+claims))).toString('base64url'); return head+'.'+claims+'.'+sig;
}
function network(data=purchase({externalAccountIdentifiers:{obfuscatedExternalAccountId:account}}), calls=[]) {
  return async(url, options={})=> {
    calls.push({url,options});
    if(url.endsWith('/certs'))return Response.json({keys:[jwk]});
    if(url==='https://oauth2.googleapis.com/token')return Response.json({access_token:'publisher-secret',expires_in:3600});
    if(url.includes('subscriptionsv2'))return Response.json(data);
    if(url.endsWith(':acknowledge'))return new Response(null,{status:204});
    if(url.endsWith(':countTokens'))return Response.json({totalTokens:100});
    if(url.endsWith(':generateContent'))return Response.json({candidates:[{content:{parts:[{text:'Jawaban'}]}}]});
    throw Error('Unexpected network call '+url);
  };
}
const request=async(path,body={},patch={})=>new Request('https://test'+path,{method:'POST',headers:{Authorization:'Bearer '+await jwt(patch),'Content-Type':'application/json','X-Play-Purchase-Token':'purchase-token'},body:JSON.stringify(body)});
test('server acknowledges only matching verified purchase',async()=> {
  const calls=[]; await verifyPurchase('token',account,env,network(purchase({externalAccountIdentifiers:{obfuscatedExternalAccountId:account},acknowledgementState:'ACKNOWLEDGEMENT_STATE_PENDING'}),calls));
  assert.equal(calls.filter(x=>x.url.endsWith(':acknowledge')).length,1);
  const rejected=[]; await assert.rejects(verifyPurchase('token','other',env,network(purchase(),rejected)));
  assert.equal(rejected.filter(x=>x.url.endsWith(':acknowledge')).length,0);
});
test('forged/expired/wrong audience identity denied before Publisher request',async()=> {
  for(const patch of [{aud:'attacker'},{exp:0},{iss:'invalid'},{iat:Math.floor(Date.now()/1000)+1000}]) {
    const calls=[]; const response=await handle(await request('/v1/purchases/verify',{purchaseToken:'token'},patch),env,network(undefined,calls));
    assert.equal(response.status,401); assert.equal(calls.filter(x=>x.url.includes('subscriptionsv2')).length,0);
  }
});
test('Play AI fails closed when billed provider is not configured',async()=>assert.equal((await handle(await request('/v1/ai/chat'),env,network())).status,503));
test('expired subscription falls back to free AI allowance',async()=> {
  const calls=[]; const response=await handle(await request('/v1/ai/chat',{messages:[{role:'user',text:'Question'}]}),{...env,PAID_AI_CONFIRMED:'true',GEMINI_API_KEY:'paid',QUOTA:fakeQuota().binding},network(purchase({subscriptionState:'SUBSCRIPTION_STATE_EXPIRED',externalAccountIdentifiers:{obfuscatedExternalAccountId:account}}),calls));
  assert.equal(response.status,200); assert.equal(calls.filter(x=>x.url.endsWith(':generateContent')).length,1);
});
function fakeQuota() {
  const values=new Map(); const state={storage:{get:async key=>structuredClone(values.get(key)),put:async(key,value)=>values.set(key,structuredClone(value)),list:async()=>new Map(values),delete:async key=>values.delete(key),setAlarm:async()=>{}},blockConcurrencyWhile:fn=>fn()};
  const instance=new Quota(state); return {values,instance,binding:{idFromName:x=>x,get:()=>({fetch:(url,opts)=>instance.fetch(new Request(url,opts))})}};
}
test('quota enforces cap, refunds failures and retains separate billing cycles',async()=> {
  const {instance,values}=fakeQuota();
  const call=(action,cycle='cycle')=>instance.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({action,cycle,limit:2,until:now+86400000})}));
  assert.equal((await call('reserve')).status,200);assert.equal((await call('reserve')).status,200);assert.equal((await call('reserve')).status,429);
  await call('refund');assert.equal(values.get('usage:cycle').count,1);assert.equal((await call('reserve','next-period')).status,200);
});
test('AI bounded model/output and refund on upstream error',async()=> {
  const quota=fakeQuota(), calls=[]; const options={...env,PAID_AI_CONFIRMED:'true',GEMINI_API_KEY:'paid',QUOTA:quota.binding};
  const net=network(undefined,calls); const body={messages:[{role:'user',text:'Question'}]};
  const response=await handle(await request('/v1/ai/chat',body),options,net); assert.equal(response.status,200);
  const generation=calls.find(x=>x.url.endsWith(':generateContent'));assert.match(generation.url,/gemini-2.5-flash-lite/); assert.equal(JSON.parse(generation.options.body).generationConfig.maxOutputTokens,768);
  const fail=async(url,opts)=>url.endsWith(':generateContent')?new Response(null,{status:503}):net(url,opts);
  assert.equal((await handle(await request('/v1/ai/chat',body),options,fail)).status,503);
  assert.equal(quota.values.get('meter').used.ai,1);
});
test('feedback is stored, requires real backend, deletion preserves other users',async()=> {
  const values=new Map([['report:other:one','other']]);
  const feedback={put:async(key,value)=>values.set(key,value),list:async({prefix})=>({keys:[...values.keys()].filter(x=>x.startsWith(prefix)).map(name=>({name})),list_complete:true}),delete:async key=>values.delete(key)};
  assert.equal((await handle(await request('/v1/feedback',{reason:'Wrong answer'}),{...env,FEEDBACK:feedback},network())).status,201);
  assert.equal(values.size,2); assert.equal((await handle(await request('/v1/delete-self'),{...env,FEEDBACK:feedback},network())).status,200);assert.equal(values.size,1);assert.ok(values.has('report:other:one'));
  assert.equal((await handle(await request('/v1/feedback',{reason:'Wrong answer'}),env,network())).status,503);
});
test('malformed or oversized input token counts prevent generation and refund quota',async()=> {
  for(const tokens of [undefined,5000]) {
    const quota=fakeQuota(),calls=[];const net=network(undefined,calls);
    const bounded=async(url,options)=>url.endsWith(':countTokens')?Response.json({totalTokens:tokens}):net(url,options);
    const response=await handle(await request('/v1/ai/chat',{messages:[{role:'user',text:'Question'}]}),{...env,PAID_AI_CONFIRMED:'true',GEMINI_API_KEY:'paid',QUOTA:quota.binding},bounded);
    assert.equal(response.status,tokens===undefined?503:413);assert.equal(quota.values.get('meter').used.ai,0);assert.equal(calls.filter(x=>x.url.endsWith(':generateContent')).length,0);
  }
});
async function freeRequest(path,body={}) {
 const r=await request(path,body);r.headers.delete('X-Play-Purchase-Token');return r;
}
test('signed Free quota ignores forged client plan and denies reserving server AI directly',async()=>{
 const q=fakeQuota(),options={...env,QUOTA:q.binding};
 const state=await handle(await freeRequest('/v1/quota/state',{tier:'unlimited',limit:999999}),options,network());
 assert.equal(state.status,200);const data=await state.json();assert.equal(data.plan_id,'free');assert.equal(data.limits.voice,10);assert.equal(data.personalAiEnabled,false);
 const denial=await handle(await freeRequest('/v1/quota/reserve',{resource:'ai',operationId:'forged_ai_id'}),options,network());assert.equal(denial.status,403);
});
test('verified server purchase survives reinstall without a device purchase token',async()=>{
 const q=fakeQuota(),options={...env,QUOTA:q.binding};
 assert.equal((await handle(await request('/v1/purchases/verify',{purchaseToken:'valid-token'}),options,network())).status,200);
 const state=await handle(await freeRequest('/v1/quota/state'),options,network());assert.equal((await state.json()).plan_id,'pro');
});
test('unpaid education sends fixed general topic only and refuses raw messages before provider call',async()=>{
 const q=fakeQuota(),calls=[],options={...env,QUOTA:q.binding,GEMINI_API_KEY:'free',PAID_AI_CONFIRMED:'false',UNPAID_EDUCATION_ENABLED:'true'};
 const net=network(undefined,calls);
 const accepted=await handle(await freeRequest('/v1/ai/chat',{topic:'budget',prompt:'private salary 1000000'}),options,net);
 assert.equal(accepted.status,200);
 const sent=calls.filter(c=>c.url.endsWith(':generateContent'));assert.equal(sent.length,1);assert.ok(!sent[0].options.body.includes('private salary'));assert.ok(sent[0].options.body.includes('konsep anggaran'));
 assert.equal((await handle(await freeRequest('/v1/ai/chat',{topic:'budget',messages:[{role:'user',text:'private salary'}]}),options,net)).status,503);
 assert.equal((await handle(await freeRequest('/v1/ai/chat',{topic:'not_allowed'}),options,net)).status,503);
 assert.equal(calls.filter(c=>c.url.endsWith(':generateContent')).length,1);
 assert.equal(q.values.get('meter').used.ai,1);
});
test('priority capacity reserves paid slots and releases them after completion',async()=>{
 const {instance}=fakeQuota();const call=(id,priority=false,release=false)=>instance.fetch(new Request('https://internal',{method:'POST',body:JSON.stringify({action:'capacity',operationId:id,priority,release})}));
 assert.equal((await call('standard1')).status,200);assert.equal((await call('standard2')).status,200);
 assert.equal((await call('standard3')).status,429);assert.equal((await call('premium3',true)).status,200);assert.equal((await call('premium4',true)).status,200);assert.equal((await call('premium5',true)).status,429);
 await call('standard1',false,true);await call('standard2',false,true);await call('premium3',true,true);assert.equal((await call('standard-new')).status,200);
});
test('AI fallback attempts/errors/timeouts are monitored separately from refunded credits',async()=>{
 const q=fakeQuota(),options={...env,QUOTA:q.binding,GEMINI_API_KEY:'paid',PAID_AI_CONFIRMED:'true'},net=network();
 const failed=async(url,opts)=>{if(url.endsWith(':generateContent'))throw new DOMException('Timeout','TimeoutError');return net(url,opts);};
 const result=await handle(await request('/v1/ai/chat',{purpose:'category_fallback',messages:[{role:'user',text:'categorize transaction'}]}),options,failed);
 assert.equal(result.status,503);const ledger=q.values.get('meter');assert.equal(ledger.used.ai,0);assert.equal(ledger.events.ai_requests,1);assert.equal(ledger.events.ai_by_plan.pro,1);assert.equal(ledger.events.fallback,1);assert.equal(ledger.events.timeout,1);
});
test('active purchase past paid expiry returns Free state without extra premium access',async()=>{
 const q=fakeQuota(),p=purchase({externalAccountIdentifiers:{obfuscatedExternalAccountId:account},lineItems:[{...purchase().lineItems[0],expiryTime:new Date(now-1).toISOString()}]});
 const response=await handle(await request('/v1/quota/state'),{...env,QUOTA:q.binding},network(p));assert.equal(response.status,200);assert.equal((await response.json()).plan_id,'free');
});
test('admin usage reports persisted plan/period and counters without tokens or reservations',async()=>{
 const q=fakeQuota(),options={...env,QUOTA:q.binding,ADMIN_TOKEN:'admin-secret'};
 await handle(await freeRequest('/v1/quota/reserve',{resource:'voice',operationId:'private_operation'}),options,network());
 await handle(await freeRequest('/v1/quota/event',{event:'local_success',count:3}),options,network());
 await handle(await freeRequest('/v1/quota/event',{event:'cloud_success',count:1}),options,network());
 const url='https://test/v1/admin/usage?account='+account;
 assert.equal((await handle(new Request(url),options,network())).status,401);
 const response=await handle(new Request(url,{headers:{Authorization:'Bearer admin-secret'}}),options,network());
 const data=await response.json();assert.equal(data.plan_id,'free');assert.equal(data.subscription_status,'FREE');assert.equal(data.used.voice,1);assert.equal(data.local_completion_percentage,75);
 assert.ok(!JSON.stringify(data).includes('private_operation'));assert.ok(!JSON.stringify(data).includes('purchase-token'));
 assert.equal((await handle(new Request('https://test/v1/admin/usage?account=bad',{headers:{Authorization:'Bearer admin-secret'}}),options,network())).status,400);
});
test('malformed client reservation is denied before touching the quota ledger',async()=>{
 const q=fakeQuota(),options={...env,QUOTA:q.binding};
 for(const resource of [undefined,'unknown',null])assert.equal((await handle(await freeRequest('/v1/quota/reserve',{resource,operationId:'request_id'}),options,network())).status,400);
 assert.equal(q.values.size,0);
});
test('retention alarm removes account association and ledger exactly at the advertised boundary',async()=>{
 const q=fakeQuota(),boundary=Date.now();q.values.set('meter',{end:boundary-30*86400000});q.values.set('purchase','sensitive-token');q.values.set('purchaseUntil',boundary);
 const clock=Date.now;Date.now=()=>boundary;
 try {await q.instance.alarm();}finally {Date.now=clock;}
 assert.equal(q.values.has('meter'),false);assert.equal(q.values.has('purchase'),false);assert.equal(q.values.has('purchaseUntil'),false);
});
test('stale device token cannot downgrade the newer server purchase or reset paid usage',async()=>{
 const q=fakeQuota(),calls=[],options={...env,QUOTA:q.binding},net=network(undefined,calls);
 await handle(await request('/v1/purchases/verify',{purchaseToken:'latest-valid-token'}),options,net);
 await handle(await request('/v1/quota/reserve',{resource:'voice',operationId:'paid_operation'}),options,net);
 const stale=await freeRequest('/v1/quota/state');stale.headers.set('X-Play-Purchase-Token','expired-old-token');
 const response=await handle(stale,options,net),data=await response.json();
 assert.equal(response.status,200);assert.equal(data.plan_id,'pro');assert.equal(data.used.voice,1);
 assert.equal(calls.filter(c=>c.url.includes('expired-old-token')).length,0);
});
test('Google no-longer-retained expired token returns Free quota rather than blocking the app',async()=>{
 const q=fakeQuota(),net=network(),expired=async(url,options)=>url.includes('subscriptionsv2')?new Response(null,{status:410}):net(url,options);
 const response=await handle(await request('/v1/quota/state'),{...env,QUOTA:q.binding},expired);
 assert.equal(response.status,200);assert.equal((await response.json()).plan_id,'free');
});
test('stale token from another signed-out account leaves Free available but cannot grant paid access',async()=>{
 const q=fakeQuota(),options={...env,QUOTA:q.binding},net=network(purchase({externalAccountIdentifiers:{obfuscatedExternalAccountId:'another-account'}}));
 const state=await handle(await request('/v1/quota/state'),options,net);
 assert.equal(state.status,200);assert.equal((await state.json()).plan_id,'free');
 const verify=await handle(await request('/v1/purchases/verify',{purchaseToken:'other-account-token'}),options,net);
 assert.equal(verify.status,403);assert.equal(q.values.has('purchase'),false);
});

test('tester grants are admin-only and persisted on the primary quota object',async()=> {
  const quota=fakeQuota();
  const denied=await handle(new Request('https://test/v1/admin/testing-access',{method:'POST',body:JSON.stringify({account,enabled:true})}),{...env,QUOTA:quota.binding},network());
  assert.equal(denied.status,401);
  const admin=await handle(new Request('https://test/v1/admin/testing-access',{method:'POST',headers:{Authorization:'Bearer private-admin'},body:JSON.stringify({account,enabled:true})}),{...env,ADMIN_TOKEN:'private-admin',QUOTA:quota.binding},network());
  assert.equal(admin.status,200);
  assert.deepEqual(await admin.json(),{enabled:true});
  const state=await handle(await request('/v1/quota/state'),{...env,QUOTA:quota.binding},network());
  assert.equal(state.status,200);
  assert.equal((await state.json()).testingAccess.enabled,true);
  const reserve=await handle(await request('/v1/quota/reserve',{resource:'voice',operationId:'tester_op_123'}),{...env,QUOTA:quota.binding},network());
  assert.equal(reserve.status,200);
  assert.equal(quota.values.get('meter').used.voice,0);
});


test('Alpha rejects malformed operations, retains AI gate and revokes without clearing usage',async()=> {
  const q=fakeQuota(), options={...env,ADMIN_TOKEN:'private-admin',QUOTA:q.binding};
  const freeRequest=async(path,body={})=>{const r=await request(path,body);r.headers.delete('X-Play-Purchase-Token');return r;};
  const admin=enabled=>handle(new Request('https://test/v1/admin/testing-access',{method:'POST',headers:{Authorization:'Bearer private-admin'},body:JSON.stringify({account,enabled})}),options,network());
  await handle(await freeRequest('/v1/quota/reserve',{resource:'voice',operationId:'before_alpha'}),options,network());
  await admin(true);
  assert.equal((await handle(await freeRequest('/v1/quota/reserve',{resource:'voice',operationId:'bad'}),options,network())).status,400);
  assert.equal((await handle(await freeRequest('/v1/quota/reserve',{resource:'ai',operationId:'alpha_ai_test'}),options,network())).status,403);
  assert.equal((await handle(await freeRequest('/v1/ai/chat'),options,network())).status,503);
  await handle(await freeRequest('/v1/quota/settle',{operationId:'before_alpha',success:false}),options,network());
  assert.equal(q.values.get('meter').used.voice,0);
  for(const resource of ['voice','ocr','pdf'])assert.equal((await handle(await freeRequest('/v1/quota/reserve',{resource,operationId:'alpha_'+resource}),options,network())).status,200);
  await admin(false);
  const state=await (await handle(await freeRequest('/v1/quota/state'),options,network())).json();
  assert.deepEqual(state.testingAccess,{enabled:false,localInput:false});
  assert.equal(state.used.voice,0);
  for(let i=0;i<10;i++)assert.equal((await handle(await freeRequest('/v1/quota/reserve',{resource:'voice',operationId:'production_'+i}),options,network())).status,200);
  assert.equal((await handle(await freeRequest('/v1/quota/reserve',{resource:'voice',operationId:'production_over'}),options,network())).status,429);
});

test('Alpha grant is isolated from another Google subject',async()=> {
  const accounts=new Map();
  const binding={idFromName:x=>x,get:id=>{if(!accounts.has(id))accounts.set(id,fakeQuota());return accounts.get(id).binding.get();}};
  const options={...env,ADMIN_TOKEN:'private-admin',QUOTA:binding};
  await handle(new Request('https://test/v1/admin/testing-access',{method:'POST',headers:{Authorization:'Bearer private-admin'},body:JSON.stringify({account,enabled:true})}),options,network());
  const other=await request('/v1/quota/state',{}, {sub:'production-subject'});other.headers.delete('X-Play-Purchase-Token');
  const state=await (await handle(other,options,network())).json();
  assert.equal(state.testingAccess.enabled,false);
  assert.equal(state.limits.voice,10);
});

function isolatedPromotionQuota() {
  const objects=new Map();
  return {idFromName:x=>x,get:id=>{
    if(!objects.has(id)) {
      const values=new Map();
      const state={storage:{get:async k=>structuredClone(values.get(k)),put:async(k,v)=>values.set(k,structuredClone(v)),delete:async k=>values.delete(k),
        list:async({prefix='',limit=1000,startAfter}={})=>new Map([...values].filter(([k])=>k.startsWith(prefix)&&(!startAfter||k>startAfter)).sort(([a],[b])=>a<b?-1:a>b?1:0).slice(0,limit)),setAlarm:async()=>{}},blockConcurrencyWhile:fn=>fn()};
      objects.set(id,new Quota(state));
    }
    return {fetch:(url,opts)=>objects.get(id).fetch(new Request(url,opts))};
  }};
}
const giftEmail='recipient@gmail.com';
const giftBody={action:'save',kind:'gift',email:giftEmail,tier:'pro',startMode:'first',durationDays:30,reason:'QA'};
const adminPromotion=(body,auth='admin-secret')=>new Request('https://test/v1/admin/promotions',{method:'POST',headers:{Authorization:'Bearer '+auth},body:JSON.stringify(body)});
async function promotionRequest(path,body={},claims={}) {
  const r=await request(path,body,{email:giftEmail,email_verified:true,...claims});
  r.headers.delete('X-Play-Purchase-Token');return r;
}
test('admin-only gift by verified email, first-use activation, subject binding, quota and revocation',async()=>{
  const options={...env,QUOTA:isolatedPromotionQuota(),ADMIN_TOKEN:'admin-secret'},net=network();
  assert.equal((await handle(adminPromotion(giftBody,'wrong'),options,net)).status,401);
  assert.equal((await handle(adminPromotion({...giftBody,tier:'free'}),options,net)).status,400);
  assert.equal((await handle(adminPromotion(giftBody),options,net)).status,200);
  const state=async claims=>(await (await handle(await promotionRequest('/v1/quota/state',{},claims),options,net)).json());
  assert.equal((await state({email_verified:false})).plan_id,'free');
  assert.equal((await state({email:'other@gmail.com'})).plan_id,'free');
  const first=await state({});
  assert.equal(first.entitlement.status,'COMPLIMENTARY');assert.equal(first.plan_id,'pro');assert.equal(first.limits.voice,500);
  assert.equal(first.entitlement.accountId,account);
  assert.equal((await state({sub:'different-subject'})).plan_id,'free');
  const res=await handle(await promotionRequest('/v1/quota/reserve',{resource:'voice',operationId:'gift_operation'}),options,net);
  assert.equal(res.status,200);assert.equal((await state({})).used.voice,1);
  assert.equal((await handle(await promotionRequest('/v1/ai/chat',{messages:[{role:'user',text:'private'}]}),options,net)).status,503);
  await handle(adminPromotion({action:'revoke',kind:'gift',email:giftEmail}),options,net);
  assert.equal((await state({})).plan_id,'free');assert.equal((await state({})).used.voice,1);
});
test('discount eligibility only for chosen verified account, not a free entitlement',async()=>{
  const options={...env,QUOTA:isolatedPromotionQuota(),ADMIN_TOKEN:'admin-secret'},net=network();
  const body={action:'save',kind:'discount',email:giftEmail,productId:'finchat_plus_monthly',offerId:'promo-50',startMode:'now',durationDays:14,reason:''};
  assert.equal((await handle(adminPromotion({...body,durationDays:null}),options,net)).status,400);
  assert.equal((await handle(adminPromotion(body),options,net)).status,200);
  const state=async claims=>(await (await handle(await promotionRequest('/v1/quota/state',{},claims),options,net)).json());
  const chosen=await state({});assert.equal(chosen.discountOffer.offerId,'promo-50');assert.equal(chosen.entitlement,null);
  assert.equal((await state({sub:'other'})).discountOffer,null);
  await handle(adminPromotion({action:'revoke',kind:'discount',email:giftEmail}),options,net);
  assert.equal((await state({})).discountOffer,null);
});
test('verified paid plan takes precedence over gift and survives gift revocation',async()=>{
  const options={...env,QUOTA:isolatedPromotionQuota(),ADMIN_TOKEN:'admin-secret'},net=network();
  await handle(adminPromotion({...giftBody,tier:'unlimited',durationDays:null}),options,net);
  await handle(await request('/v1/purchases/verify',{purchaseToken:'valid-token'}),options,net);
  const state=async()=>await (await handle(await promotionRequest('/v1/quota/state'),options,net)).json();
  assert.equal((await state()).entitlement.status,'ACTIVE');assert.equal((await state()).plan_id,'pro');
  await handle(adminPromotion({action:'revoke',kind:'gift',email:giftEmail}),options,net);
  assert.equal((await state()).entitlement.status,'ACTIVE');
});
test('scheduled grant waits; deleting account removes bound gift',async()=>{
  const options={...env,QUOTA:isolatedPromotionQuota(),ADMIN_TOKEN:'admin-secret'},net=network();
  await handle(adminPromotion({...giftBody,startMode:'scheduled',startsAt:new Date(Date.now()+86400000).toISOString()}),options,net);
  const state=async()=>await (await handle(await promotionRequest('/v1/quota/state'),options,net)).json();
  assert.equal((await state()).entitlement,null);
  await handle(adminPromotion({...giftBody,startMode:'now',durationDays:null}),options,net);
  assert.equal((await state()).entitlement.permanent,true);
  const feedback={list:async()=>({keys:[],list_complete:true}),delete:async()=>{}};
  assert.equal((await handle(await promotionRequest('/v1/delete-self'),{...options,FEEDBACK:feedback},net)).status,200);
  assert.equal((await state()).entitlement,null);
  assert.deepEqual((await (await handle(adminPromotion({action:'list'}),options,net)).json()).records,[]);
});
test('admin shell contains no data or token and has CSP',async()=>{
 const response=await handle(new Request('https://test/admin/promotions'),{ADMIN_TOKEN:'secret-admin-value'},network());
 assert.equal(response.status,200);assert.match(response.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);
 assert.ok(!(await response.text()).includes('secret-admin-value'));
});

test('admin dashboard gates private controls and has explicit login, cancel and list feedback',async()=>{
 const response=await handle(new Request('https://test/admin/promotions'),{ADMIN_TOKEN:'hidden-secret'},network());
 const html=await response.text();
 assert.match(html,/<div id="app" hidden>/);
 assert.match(html,/id="loginForm"/);
 assert.match(html,/id="cancel"/);
 assert.match(html,/id="search"/);
 assert.match(html,/Login berhasil/);
 assert.match(html,/Admin Token salah/);
 assert.match(html,/akses tersimpan/);
 assert.match(html,/Cabut akses/);
 assert.ok(!html.includes('hidden-secret'));
 const js=html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1];
 assert.doesNotThrow(()=>new Function(js));
});

test('free model fallback is ordered, bounded, strips thought parts, and cools down failed models',async()=>{
 const {freeEducation}=await import('./worker.mjs');
 const options={GEMINI_API_KEY:'free-test',PAID_AI_CONFIRMED:'false',UNPAID_EDUCATION_ENABLED:'true'},cooldowns=new Map(),calls=[];
 const net=async(url,opts)=>{calls.push({url,opts});if(url.endsWith(':countTokens'))return Response.json({totalTokens:100});if(url.includes('gemma-4-26b'))return new Response(null,{status:429});if(url.includes('gemma-4-31b'))return new Response(null,{status:503});return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'hidden'},{text:'Edukasi umum'}]}}]});};
 const answer=await freeEducation('fixed general topic',options,net,cooldowns);
 assert.deepEqual(answer,{text:'Edukasi umum',model:'gemini-3.1-flash-lite'});
 assert.equal(calls.filter(c=>c.url.endsWith(':generateContent')).length,3);
 assert.equal(JSON.parse(calls.at(-1).opts.body).generationConfig.maxOutputTokens,768);
 assert.equal(JSON.parse(calls.at(-1).opts.body).generationConfig.thinkingConfig.thinkingLevel,'MINIMAL');
 calls.length=0;await freeEducation('fixed general topic',options,net,cooldowns);
 assert.ok(calls.every(c=>!c.url.includes('gemma-4-')));
});
test('free model fallback stops on safety/credential rejection or oversized input',async()=>{
 const {freeEducation}=await import('./worker.mjs');
 const options={GEMINI_API_KEY:'free-test',PAID_AI_CONFIRMED:'false',UNPAID_EDUCATION_ENABLED:'true'};
 let calls=0;
 await assert.rejects(freeEducation('general',options,async url=>{calls++;return url.endsWith(':countTokens')?Response.json({totalTokens:20}):Response.json({promptFeedback:{blockReason:'SAFETY'}})},new Map()),{message:'ai_safety_blocked'});
 assert.equal(calls,2);calls=0;
 await assert.rejects(freeEducation('general',options,async()=>{calls++;return new Response(null,{status:401})},new Map()),{message:'ai_credentials_unavailable'});
 assert.equal(calls,1);calls=0;
 await assert.rejects(freeEducation('general',options,async()=>{calls++;return Response.json({totalTokens:5000})},new Map()),{status:413});
 assert.equal(calls,1);
});
test('fixed-topic fallback charges one credit only, all-model failure refunds and private data never leaves',async()=>{
 const q=fakeQuota(),calls=[],options={...env,QUOTA:q.binding,GEMINI_API_KEY:'free',PAID_AI_CONFIRMED:'false',UNPAID_EDUCATION_ENABLED:'true'};
 const net=network(undefined,calls);
 const fallback=async(url,opts)=>url.includes('gemma-4-26b')&&url.endsWith(':generateContent')?new Response(null,{status:429}):net(url,opts);
 const first=await handle(await freeRequest('/v1/ai/chat',{topic:'emergency',prompt:'private salary 123456789'}),options,fallback);
 assert.equal(first.status,200);assert.equal((await first.json()).model,'gemma-4-31b-it');
 assert.equal(q.values.get('meter').used.ai,1);
 assert.ok(calls.filter(c=>c.url.includes('generativelanguage')).every(c=>!c.options.body.includes('private salary')));
 const fail=async(url,opts)=>url.includes('generativelanguage')?new Response(null,{status:503}):net(url,opts);
 assert.equal((await handle(await freeRequest('/v1/ai/chat',{topic:'budget'}),options,fail)).status,503);
 assert.equal(q.values.get('meter').used.ai,1);
});

test('education answers are plain text, preserve paragraphs and remove raw Markdown',async()=>{
 const {formatEducationText}=await import('./worker.mjs');
 const input='**Dana darurat** adalah tabungan.\n\n**Poin utama:**\n* **Tujuan:** Membayar kebutuhan mendesak.\n* Dana harus **likuid**.';
 assert.equal(formatEducationText(input),'Dana darurat adalah tabungan.\n\nPoin utama:\n• Tujuan: Membayar kebutuhan mendesak.\n• Dana harus likuid.');
 assert.equal(formatEducationText('## Penjelasan\n\n\n- **Contoh:** Rp 500.000\n- _Simpan terpisah_.'),'Penjelasan\n\n• Contoh: Rp 500.000\n• Simpan terpisah.');
 assert.equal(formatEducationText('Anggaran membantu mengatur uang.\n\nMisalnya, sisihkan Rp 100.000 setiap bulan.'),'Anggaran membantu mengatur uang.\n\nMisalnya, sisihkan Rp 100.000 setiap bulan.');
 assert.equal(formatEducationText('**'),'');
 assert.equal(formatEducationText('1. Siapkan dana.\n2. Gunakan jika perlu.'),'1. Siapkan dana.\n2. Gunakan jika perlu.');
});
test('free education prompt requests natural plain Indonesian and output formatting is applied before response',async()=>{
 const q=fakeQuota(),calls=[],options={...env,QUOTA:q.binding,GEMINI_API_KEY:'free',PAID_AI_CONFIRMED:'false',UNPAID_EDUCATION_ENABLED:'true'};
 const net=network(undefined,calls);
 const decorated=async(url,opts)=>{
   if(url.endsWith(':generateContent')){calls.push({url,options:opts});return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'**Dana darurat** adalah tabungan.\n\n* **Contoh:** Rp 500.000'}]}}]});}
   return net(url,opts);
 };
 const result=await handle(await freeRequest('/v1/ai/chat',{topic:'emergency'}),options,decorated);
 assert.equal(result.status,200);assert.equal((await result.json()).text,'Dana darurat adalah tabungan.\n\n• Contoh: Rp 500.000');
 const payload=JSON.parse(calls.find(c=>c.url.endsWith(':generateContent')).options.body);
 assert.match(payload.contents[0].parts[0].text,/bahasa Indonesia sehari-hari/);
 assert.match(payload.contents[0].parts[0].text,/Keluarkan teks biasa saja/);
 assert.match(payload.contents[0].parts[0].text,/konsep dana darurat/);
 assert.equal(q.values.get('meter').used.ai,1);
});
