import { bodyOf, fail, json, now, ok, uid } from "./utils.mjs";
export async function handleEvents(request,env){
 if(request.method!=="POST")return fail("method_not_allowed","POST is required.",405);
 let body;try{body=await request.json();}catch{return fail("invalid_json","Invalid JSON.",400);}
 const allowed=new Set(["task_start","task_complete","task_error","page_leave","session_start","session_end","price_view","paywall_shown","cta_click","first_paid_use"]);const name=String(body.name||body.event_name||"");if(!allowed.has(name))return fail("invalid_event","Unknown event.",400);
 const requestOrigin=new URL(request.url).origin;let path="/";try{const parsed=new URL(body.path||"/",requestOrigin);if(parsed.origin!==requestOrigin)return fail("invalid_path","Path must be same-origin.",400);path=parsed.pathname;}catch{return fail("invalid_path","Invalid path.",400);}
 const props=body.props&&typeof body.props==="object"?body.props:{};const sid=typeof body.sid==="string"?body.sid:"";
 const aggregate=Boolean(sid);const safe={};for(const key of ["tier","plan","operation","capability","reason","where","moment","offer","retry","attempt_id"]){if(props[key]!==undefined)safe[key]=String(props[key]).slice(0,120);}if(!aggregate)delete safe.attempt_id;
 await env.DB.prepare("INSERT INTO shipsite_events(id,event_type,path,props,created_at,sid,updated_at) VALUES(?,?,?,?,?,?,?)").bind(uid("event"),name,path,JSON.stringify(safe),now(),aggregate?sid:null,now()).run();
 const date=now().slice(0,10);await env.DB.prepare(`INSERT INTO owner_analytics_aggregates(event_date,event_name,session_count,event_count,amount_usd,updated_at) VALUES(?,?,?,1,0,?) ON CONFLICT(event_date,event_name) DO UPDATE SET session_count=session_count+excluded.session_count,event_count=event_count+1,updated_at=excluded.updated_at`).bind(date,name,aggregate?1:0,now()).run();return ok({recorded:true});
}
