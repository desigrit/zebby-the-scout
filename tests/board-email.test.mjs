import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { defaultSchedule } from "../shared/board-digest.ts";
import { boardEmailService, resendDelivery } from "../credits-service/board-email.ts";
import { emailArtwork } from "../scripts/build-board-email.mjs";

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
  const open = () => boardEmailService({art,deliver,now:()=>now,file});
  let service = open();
  t.after(()=>service.close());
  const call = (path,body,token="",ip="192.0.2.15")=>service.handle("POST","/v1/board-email/"+path,body,token,ip);
  async function request() {
    const {challenge}=await call("request",{email});
    const code=mails.at(-1).text.match(/\d{6}/)[0];
    return {challenge,code,email};
  }
  async function verify() { return (await call("verify",await request())).token; }
  return { mails, call, request, verify, advance:ms=>{now+=ms}, fail:value=>{fail=value},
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
  assert.match(message.html,/14 boards checked/);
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
  restart();
  assert.deepEqual(await send(),{sent:true});
  assert.equal(mails.length,3);
  const stored=await readFile(file);
  for (const datum of [email,job.url,job.title,token]) assert.ok(!stored.includes(datum));
});
