// Complimentary access and Google Play offer eligibility. No payment endpoint.
import {catalog} from './plans.generated.mjs';
const DAY=86400000, FOREVER='9999-12-31T00:00:00.000Z';
const kinds=['gift','discount'];
const products=new Set(catalog.flatMap(p=>Object.values(p.products)));
const tiers=new Set(catalog.filter(p=>p.tier!=='free').map(p=>p.tier));
const result=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export function normalizeEmail(value) {
  if(typeof value!=='string')return null;
  const email=value.trim().toLowerCase();
  return email.length<=254 && /^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email)?email:null;
}
export function authoritativeEmail(claims) {
  const email=normalizeEmail(claims.email);
  if(!email || claims.email_verified!==true)return null;
  return email.endsWith('@gmail.com') || (typeof claims.hd==='string' && email.split('@')[1]===claims.hd.toLowerCase())?email:null;
}
const keyFor=(kind,email)=>'promotion:'+kind+':'+email;
const subjectKey=account=>'promotion-subject:'+account;
const validAccount=account=>typeof account==='string' && /^[a-f0-9]{64}$/.test(account);
const timestamp=n=>new Date(n).toISOString();
const history=(record,action,now)=>[...(record?.history??[]).slice(-19),{action,at:timestamp(now)}];
function expiry(record) {
  if(record.startsAt==null)return null;
  return record.durationDays===null?FOREVER:timestamp(Date.parse(record.startsAt)+record.durationDays*DAY);
}
function validate(input,now) {
  const email=normalizeEmail(input.email);
  if(!email || !kinds.includes(input.kind) || !['now','first','scheduled'].includes(input.startMode))return null;
  if(input.durationDays!==null && (!Number.isInteger(input.durationDays)||input.durationDays<1||input.durationDays>3650))return null;
  if(input.kind==='discount' && (input.durationDays===null || !products.has(input.productId) || typeof input.offerId!=='string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(input.offerId)))return null;
  if(input.kind==='gift' && !tiers.has(input.tier))return null;
  if(typeof input.reason!=='string'||input.reason.length>200)return null;
  const start=input.startMode==='scheduled'?Date.parse(input.startsAt):now;
  if(!Number.isFinite(start)||start<now-DAY||start>now+3650*DAY)return null;
  return {email,kind:input.kind,reason:input.reason.trim(),durationDays:input.durationDays,startMode:input.startMode,startsAt:input.startMode==='first'?null:timestamp(start),
    ...(input.kind==='gift'?{tier:input.tier}:{productId:input.productId,offerId:input.offerId})};
}
const visible=record=>({...record,expiresAt:expiry(record)});
export async function promotionRegistry(state,input,now=Date.now()) {
  return state.blockConcurrencyWhile(async()=>{
    const store=state.storage, action=input.action;
    if(action==='promotion:list') {
      const cursor=typeof input.cursor==='string'&&input.cursor.startsWith('promotion:')?input.cursor:undefined;
      const rows=[...(await store.list({prefix:'promotion:',limit:101,...(cursor?{startAfter:cursor}:{})})).entries()];
      return result({records:rows.slice(0,100).map(([,r])=>visible(r)),cursor:rows.length>100?rows[99][0]:null});
    }
    if(action==='promotion:save') {
      const data=validate(input,now);
      if(!data)return result({error:'invalid_promotion'},400);
      const key=keyFor(data.kind,data.email), old=await store.get(key);
      const record={...data,account:old?.account??null,revokedAt:null,updatedAt:timestamp(now),history:history(old,'saved',now)};
      await store.put(key,record);
      return result({record:visible(record)});
    }
    if(action==='promotion:revoke'||action==='promotion:remove') {
      const email=normalizeEmail(input.email);
      if(!email||!kinds.includes(input.kind))return result({error:'invalid_promotion'},400);
      const key=keyFor(input.kind,email), record=await store.get(key);
      if(!record)return result({error:'not_found'},404);
      if(action==='promotion:remove') {
        await store.delete(key);
        if(record.account) {
          const index=subjectKey(record.account), keys=(await store.get(index)??[]).filter(k=>k!==key);
          if(keys.length)await store.put(index,keys);else await store.delete(index);
        }
        return result({removed:true});
      }
      record.revokedAt=timestamp(now);record.updatedAt=timestamp(now);record.history=history(record,'revoked',now);
      await store.put(key,record);
      return result({record:visible(record)});
    }
    if(!validAccount(input.account))return result({error:'invalid_account'},400);
    const email=normalizeEmail(input.email);
    if(action==='promotion:delete-self') {
      const index=subjectKey(input.account), keys=new Set(await store.get(index)??[]);
      if(email)for(const kind of kinds)keys.add(keyFor(kind,email));
      for(const key of keys) {
        const record=await store.get(key);
        if(record && (record.account===input.account || (!record.account && record.email===email)))await store.delete(key);
      }
      await store.delete(index);
      return result({deleted:true});
    }
    if(action!=='promotion:lookup')return result({error:'invalid_action'},400);
    if(!email)return result({gift:null,discount:null});
    const active={gift:null,discount:null};
    for(const kind of kinds) {
      const key=keyFor(kind,email);let record=await store.get(key);
      if(!record||record.revokedAt||(record.account&&record.account!==input.account))continue;
      if(record.startsAt && (Date.parse(record.startsAt)>now || Date.parse(expiry(record))<=now))continue;
      if(!record.account||!record.startsAt) {
        record={...record,account:input.account,startsAt:record.startsAt??timestamp(now),updatedAt:timestamp(now),history:history(record,'claimed',now)};
        const index=subjectKey(input.account), keys=await store.get(index)??[];
        await store.put(index,[...new Set([...keys,key])]);await store.put(key,record);
      }
      const expiresAt=expiry(record);
      if(kind==='gift')active.gift={active:true,accountId:input.account,tier:record.tier,startsAt:record.startsAt,expiresAt,status:'COMPLIMENTARY',basePlan:'complimentary',permanent:record.durationDays===null};
      else active.discount={productId:record.productId,offerId:record.offerId,expiresAt};
    }
    return result(active);
  });
}
