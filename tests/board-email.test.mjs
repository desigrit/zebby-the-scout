import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import sharp from "sharp";
import { defaultSchedule } from "../shared/board-digest.ts";
import { boardEmailService, resendDelivery } from "../credits-service/board-email.ts";
import { unsubscribeResponse } from "../credits-service/board-unsubscribe.ts";
import { emailArtwork } from "../scripts/build-board-email.mjs";
import { emailRenderer } from "../credits-service/board-email-template.ts";
import cities from "../credits-service/cities/catalog.json" with { type: "json" };
import { firstCity } from "../credits-service/cities/match.ts";

const art = await emailArtwork();
const email = "reader@example.com", schedule = { ...defaultSchedule, enabled:true, email };
const job = {company:"Figma", title:"Product Manager", location:"Seattle, WA", url:"https://example.org/jobs/42"};
const digest = {id:randomUUID(), date:"2026-12-21", checked:14, listings:[job, {...job,title:"AI & <script>bad</script>",url:job.url+"?x=1&y=2"}]};
function fixture(t, file=":memory:") {
  const mails = [];
  let now = Date.UTC(2026,11,21,11), fail = false;
  const deliver = resendDelivery("test-only",async(url,init)=>{
    assert.equal(url,"https://api.resend.com/emails");
    assert.equal(init.redirect,"error");
    assert.equal(init.headers.Authorization,"Bearer test-only");
    mails.push({ ...JSON.parse(init.body), key:init.headers["Idempotency-Key"] });
    if (fail) return Response.json({error:"private provider message"},{status:500});
    return Response.json({id:randomUUID()});
  });
  const open = () => boardEmailService({art,deliver,now:()=>now,file,publicUrl:"https://mail.example.org"});
  let service = open();
  t.after(()=>service.close());
  const call = (path,body,token="",ip="192.0.2.15")=>service.handle("POST","/v1/board-email/"+path,body,token,ip);
  async function request(address=email) {
    const {challenge}=await call("request",{email:address});
    const code=mails.at(-1).text.match(/\d{6}/)[0];
    return {challenge,code,email:address};
  }
  async function verify(address=email) { return (await call("verify",await request(address))).token; }
  async function visit(url, body) {
    const form=new Response(body);
    return unsubscribeResponse(new URL(url),body ? "POST" : "GET",form.headers.get("content-type") || "",
      new Uint8Array(await form.arrayBuffer()),service.unsubscribe);
  }
  return { mails, call, request, verify, visit, advance:ms=>{now+=ms}, fail:value=>{fail=value},
    restart:()=>{service.close();service=open()} };
}

test("one-time codes are rate limited, bound to the address and expire after ten minutes or five bad guesses",async t=>{
  const {call,request,advance,mails}=fixture(t);
  const first=await request();
  assert.deepEqual(mails[0].to,[email]);
  assert.doesNotMatch(JSON.stringify(mails[0]),new RegExp(first.challenge));
  await assert.rejects(request(),{status:429});
  await assert.rejects(call("verify",{...first,email:"other@example.com"}),{status:400});
  for(let i=0;i<5;i++)await assert.rejects(call("verify",{...first,code:first.code==="111111"?"222222":"111111"}),{status:400});
  await assert.rejects(call("verify",first),{status:400});
  advance(60_000);
  const second=await request();
  advance(600_000);
  await assert.rejects(call("verify",second),{status:400});
  const third=await request();
  await call("verify",third);
  await assert.rejects(call("verify",third),{status:400});
  assert.equal(mails.length,3);
});
test("server renders the fixed sender, escaped text, links and inline artwork only for the verified address",async t=>{
  const {call,verify,mails}=fixture(t);
  const send=(body,token)=>call("send",body,token);
  await assert.rejects(send({schedule,digest}),{status:401});
  const token=await verify();
  await assert.rejects(send({schedule:{...schedule,email:"another@example.org"},digest},token),{status:401});
  for (const url of ["javascript:bad","http://example.org","https://user:pwd@example.org","https://example.org:8888/"]) {
    await assert.rejects(send({schedule,digest:{...digest,listings:[{...job,url}]}},token),{name:"ZodError"});
  }
  await assert.rejects(send({schedule,digest,html:"bad"},token),{name:"ZodError"});
  await send({schedule,digest},token);
  const message=mails[1];
  assert.equal(message.from,"Zebby <jobs@updates.zebbythescout.com>");
  assert.deepEqual(message.to,[email]);
  assert.equal(message.subject,"2 new openings at Figma");
  assert.match(message.text,/Product Manager/);
  assert.match(message.html,/Monday, December 21<\/div>/);
  assert.doesNotMatch(message.html + message.text,/boards? checked|saved boards?/i);
  assert.match(message.html,/AI &amp; &lt;script&gt;/);
  assert.match(message.html,/x=1&amp;y=2/);
  assert.doesNotMatch(message.html,/<script>/);
  assert.equal(message.attachments.length,3);
  for (const item of message.attachments) {
    assert.ok(message.html.includes("cid:"+item.content_id));
    assert.ok(Buffer.from(item.content,"base64").length>100);
  }
  await call("remove",{},token);
  await assert.rejects(send({schedule,digest},token),{status:401});
  assert.equal(mails.length,2);
});
test("provider retries share one idempotency key and successful deliveries survive service restarts",async t=>{
  const profile=await mkdtemp(path.join(tmpdir(),"zebby-mail-"));
  const file=path.join(profile,"mail.sqlite");
  const {call,verify,mails,fail,restart}=fixture(t,file);
  t.after(()=>rm(profile,{recursive:true,force:true,maxRetries:3}));
  const token=await verify();
  const send=()=>call("send",{schedule,digest},token);
  fail(true);
  await assert.rejects(send(),{status:503,message:"Email delivery is temporarily unavailable. Try again later."});
  fail(false);
  await send();
  assert.equal(mails[1].key,mails[2].key);
  assert.deepEqual(mails[1].headers,mails[2].headers);
  restart();
  assert.deepEqual(await send(),{sent:true});
  assert.equal(mails.length,3);
  const stored=await readFile(file);
  const key = new URL(mails[1].headers["List-Unsubscribe"].slice(1,-1)).searchParams.get("key");
  for (const datum of [email,job.url,job.title,token,key]) assert.ok(!stored.includes(datum));
});

test("the city library contains 200 distinct inline illustrations with round-tripping aliases",async ()=>{
  assert.equal(cities.length,200);
  assert.equal(new Set(Object.values(art.cities)).size,200);
  for (const {id,name,aliases=[]} of cities) {
    for (const location of [name,...aliases]) assert.equal(firstCity([{location}]),id,location);
    const png=Buffer.from(art.cities[id],"base64");
    assert.ok(png.length<25000,id);
    const meta=await sharp(png).metadata();
    assert.deepEqual([meta.format,meta.width,meta.hasAlpha],["png",440,true],id);
  }
});

test("the first known city wins in listing order and then in location order",()=>{
  const match=(...locations)=>firstCity(locations.map(location=>({location})));
  assert.equal(match("Remote, US","Unknown | Berlin, DE / Paris","San Francisco"),"berlin");
  assert.equal(match("Remote - Zürich; NYC"),"zurich");
  assert.equal(match("South San Francisco, CA | SF"),"south-san-francisco");
  assert.equal(match("San José, Costa Rica / Seattle"),"san-jose-costa-rica");
  assert.equal(match("SÃO PAULO, BR"),"sao-paulo");
  assert.equal(match("Cambridge, United Kingdom"),"cambridge-uk");
  assert.equal(match("Greater London • Singapore"),"london");
  assert.equal(match("New York State | Vancouver, WA | 東京"),"tokyo");
  assert.equal(match("London, Ontario","Paris, TX","Parisian","New Yorker","Washington state",""),undefined);
});

test("a single role leads, with no unrelated artwork when the location is absent",()=>{
  const single={...job,company:"Google - Accessibility, App Store",title:"Learn more about Group Product Manager",location:""};
  const mail=emailRenderer(art)(schedule,{...digest,listings:[single]},"https://example.org/unsubscribe");
  assert.equal(mail.subject,"1 new opening at Google");
  assert.match(mail.html,/<h1[^>]*>Group Product Manager<\/h1>/);
  assert.match(mail.html,/Google · Accessibility, App Store/);
  assert.match(mail.html,/View opening/);
  assert.doesNotMatch(mail.html,/Georgia|Learn more about|city-|bay\.png|<body[^>]*background/i);
  assert.equal(mail.attachments.length,2);
  const noCity=emailRenderer(art)(schedule,{...digest,listings:[{...single,title:"London analyst",company:"Paris",location:"Remote"}]},"https://example.org/unsubscribe");
  assert.ok(!noCity.attachments.some(a=>a.filename.startsWith("city-")));
});

test("mixed boards preserve role order, reuse marks and embed only the first matching city",()=>{
  const listings=[{...job,location:"Remote",title:"First job"},{...job,company:"Lyft",location:"Toronto; Seattle",title:"Second job"},
    {...job,title:"Third job"}];
  const mail=emailRenderer(art)(schedule,{...digest,listings},"https://example.org/unsubscribe");
  for(const body of [mail.text,mail.html.slice(mail.html.indexOf("<h1"))]) {
    assert.match(body,/First job[\s\S]+Second job[\s\S]+Third job/);
  }
  assert.deepEqual(mail.attachments.filter(a=>a.filename.startsWith("city-")).map(a=>a.filename),["city-toronto.png"]);
  assert.equal(mail.attachments.length,4);
  assert.doesNotMatch(mail.html,/<img[^>]*src="(?!cid:)/);
});

test("the brand and company marks have transparent PNG corners, including light-on-dark artwork",async t=>{
  const {verify,call,mails}=fixture(t);
  const listings=["Figma","Lyft","Reddit","Activeloop"].map((company,i)=>({...job,company,url:job.url+i}));
  await call("send",{schedule,digest:{...digest,listings}},await verify());
  const marks=mails.at(-1).attachments.filter(a=>a.filename.startsWith("mark-"));
  assert.equal(marks.length,4);
  for (const part of [mails.at(-1).attachments[0],...marks]) {
    assert.equal(part.content_type,"image/png");
    const image=sharp(Buffer.from(part.content,"base64"));
    assert.equal((await image.metadata()).format,"png");
    const {data,info}=await image.raw().toBuffer({resolveWithObject:true});
    const side=part.filename==="zebby.png"?96:42;
    assert.deepEqual([info.width,info.height,info.channels],[side,side,4]);
    assert.equal(data[3],0,part.filename);
    assert.ok(data.some((value,i)=>i%4===3 && value===255));
  }
});

test("the footer confirms on POST, revokes all schedules only at this address and cannot undo a later opt-in",async t=>{
  const {call,verify,request,mails,advance,visit}=fixture(t);
  const a=await verify();
  assert.equal(mails[0].headers,undefined);
  advance(61_000);
  const b=await verify(email.toUpperCase());
  const other=await verify("second@example.org");
  await call("send",{schedule,digest},a);
  const message=mails.at(-1);
  const link=message.headers["List-Unsubscribe"].slice(1,-1);
  assert.match(link,/^https:\/\/mail\.example\.org\/v1\/board-email\/unsubscribe\?key=[a-f0-9]{64}$/);
  assert.ok(message.text.includes(link) && message.html.includes('href="'+link+'"'));
  assert.ok(!link.includes(a) && !link.includes(email));
  assert.equal(message.headers["List-Unsubscribe-Post"],"List-Unsubscribe=One-Click");
  const confirm=new URLSearchParams({confirm:"unsubscribe"});
  assert.match(await visit(link),/<form method="post">/);
  await assert.rejects(visit(link,new URLSearchParams({confirm:"no"})),{status:400});
  await assert.rejects(visit(link.slice(0,-1),confirm),{status:400});
  assert.match(await visit(link.replace(/key=.*/,"key="+"a".repeat(64)),confirm),/no longer active/);
  assert.deepEqual(await call("subscription",{},a),{active:true});
  advance(61_000);
  const pending=await request();
  assert.match(await visit(link,confirm),/You’re unsubscribed/);
  await assert.rejects(call("verify",pending),{status:400});
  for(const token of [a,b]){
    await assert.rejects(call("subscription",{},token),{status:401});
    await assert.rejects(call("send",{schedule,digest:{...digest,id:randomUUID()}},token),{status:401});
  }
  assert.deepEqual(await call("subscription",{},other),{active:true});
  advance(61_000);
  const fresh=await verify();
  assert.match(await visit(link,confirm),/no longer active/);
  assert.deepEqual(await call("subscription",{},fresh),{active:true});
});

test("one-click mail client POSTs are idempotent for both supported form encodings across restarts",async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),"zebby-unsubscribe-"));
  const {call,verify,mails,visit,advance,restart}=fixture(t,path.join(dir,"db.sqlite"));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}));
  for(const body of [new FormData(),new URLSearchParams()]){
    const key=await verify();
    await call("send",{schedule,digest:{...digest,id:randomUUID()}},key);
    const link=mails.at(-1).headers["List-Unsubscribe"].slice(1,-1);
    body.set("List-Unsubscribe","One-Click");
    restart();
    assert.equal(await visit(link,body),"");
    restart();
    assert.equal(await visit(link,body),"");
    await assert.rejects(call("subscription",{},key),{status:401});
    advance(61_000);
  }
});
