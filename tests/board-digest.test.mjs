import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DeliveryError } from "../desktop/board-digest-mail.ts";
import { defaultSchedule, localDate, nextBoardCheck, scheduleSchema } from "../shared/board-digest.ts";
import { BoardDigestScheduler, uniqueOpenings } from "../desktop/board-digest-scheduler.ts";
const setup = {...defaultSchedule,enabled:true,email:"person@example.com"};
const monday = new Date(2026,11,21,11);
const job = {company:"Figma",title:"Product Manager",location:"Seattle, WA",url:"https://example.org/jobs/42"};
const batch = {total:3,checked:3,listings:[job]};
const secret = "a".repeat(64);
async function fixture(t, overrides={}) {
  const profile=await mkdtemp(path.join(tmpdir(),"zebby-digest-"));
  t.after(()=>rm(profile,{recursive:true,force:true}));
  const calls = {checks:0,verified:0,messages:[],now:new Date(+monday-60_000)};
  const deps = { profile, protect:str=>Buffer.from(str).toString("base64"), reveal:str=>Buffer.from(str,"base64").toString(),
    changed(){}, ready:()=>true, now:()=>calls.now, requestCode:async()=>"challenge",
    verify:async(email,challenge,code)=>{assert.equal(code,"123456");assert.equal(challenge,"challenge");calls.verified++;return secret},
    revoke:async()=>{},checkSubscription:async()=>{},
    check:async()=>{calls.checks++;return batch},send:async(_pw,_schedule,msg)=>{calls.messages.push(msg)}, ...overrides };
  const scheduler=new BoardDigestScheduler(deps);
  await scheduler.open("test.sqlite");
  await scheduler.requestCode(setup.email);
  return {scheduler,profile,calls,deps};
}
test("new installs are opt-in and weekdays advance by local calendar day",()=>{
  assert.equal(nextBoardCheck(defaultSchedule,monday),null);
  assert.equal(nextBoardCheck(setup,new Date(2026,11,18,11)),+monday);
  assert.equal(nextBoardCheck({...setup,frequency:"daily"},new Date(2026,11,20,12)),+monday);
  assert.equal(nextBoardCheck({...setup,frequency:"custom",days:[3,5],time:"16:30"},monday),+new Date(2026,11,23,16,30));
  assert.equal(nextBoardCheck({...setup,frequency:"weekly",days:[1]},monday),+new Date(2026,11,28,11));
  assert.equal(localDate(new Date(2027,0,1,0,0)),"2027-01-01");
  for (const invalid of [{days:[]},{days:[1,1]},{time:"24:30"},{email:"foo@example.com,bar@example.com"},
    {email:"person@example.com\nBcc: person@example.org"},{sender:"another@example.org"}]) {
    assert.equal(scheduleSchema.safeParse({...setup,...invalid}).success,false);
  }
});
test("unsubscribing while offline stops a scheduled check before model use and stays off after restart",async t=>{
  const {scheduler,calls,deps}=await fixture(t,{checkSubscription:async token=>{
    assert.equal(token,secret);
    throw new DeliveryError(401,"unsubscribed");
  }});
  await scheduler.configure(setup,"123456");
  calls.now=monday;
  await scheduler.tick();
  const next=new BoardDigestScheduler(deps);
  await next.open("test.sqlite");
  assert.equal(next.enabled,false);
  assert.equal(next.status.verified,false);
  assert.equal(next.status.schedule.time,setup.time);
  assert.equal(calls.checks,0);
  assert.deepEqual(calls.messages,[]);
});
test("temporary subscription check failures back off and retry inside the due window without duplicate work",async t=>{
  let attempts=0;
  const {scheduler,calls}=await fixture(t,{checkSubscription:async()=>{
    if(++attempts===1)throw new Error("offline");
  }});
  await scheduler.configure(setup,"123456");
  calls.now=monday;
  await scheduler.tick();
  await scheduler.tick();
  assert.equal(calls.checks,0);
  assert.equal(attempts,1);
  assert.equal(scheduler.enabled,true);
  calls.now=new Date(+monday+60_000);
  await scheduler.tick();
  await scheduler.tick();
  assert.equal(attempts,2);
  assert.equal(calls.checks,1);
  assert.equal(calls.messages.length,1);
});
test("a due check is claimed before model work, runs once and never leaks credentials into the UI",async t=>{
  const {scheduler,profile,calls,deps}=await fixture(t);
  await scheduler.configure(setup,"123456");
  assert.equal(calls.verified,1);
  assert.equal(JSON.stringify(scheduler.status).includes(secret),false);
  const disk=await readFile(path.join(profile,(await readdir(profile))[0]),"utf8");
  assert(!disk.includes(secret) && !disk.includes(setup.email));
  await scheduler.tick();
  assert.equal(calls.checks,0);
  calls.now=monday;
  await Promise.all([scheduler.tick(),scheduler.tick()]);
  const reopened=new BoardDigestScheduler(deps);
  await reopened.open("test.sqlite");
  await reopened.tick();
  assert.equal(calls.checks,1);
  assert.equal(calls.messages.length,1);
  assert.equal(calls.messages[0].checked,3);
  await reopened.open("other.sqlite");
  assert.equal(reopened.status.verified,false);
  assert.equal(reopened.enabled,false);
  await reopened.open("test.sqlite");
  await assert.rejects(reopened.configure({...setup,email:"another@example.org"}), /code/);
  await reopened.configure({...setup,enabled:false});
  assert.equal(reopened.enabled,false);
  await reopened.remove();
  assert.deepEqual(await readdir(profile),[]);
});
test("no jobs, busy sessions and late wake-ups do not create duplicate mail or catch-up charges",async t=>{
  let ready=false,checks=0;
  const {scheduler,calls}=await fixture(t,{ready:()=>ready,check:async()=>{checks++;return {...batch,listings:[]}}});
  await scheduler.configure(setup,"123456");
  calls.now=monday;await scheduler.tick();assert.equal(checks,0);
  ready=true;await scheduler.tick();assert.equal(checks,1);
  assert.deepEqual(calls.messages,[]);
  calls.now=new Date(2026,11,22,13);await scheduler.tick();assert.equal(checks,1);
});
test("mail retries survive restart with the same message and no second check",async t=>{
  const ids=[];
  const {scheduler,calls,deps}=await fixture(t,{send:async(_pw,_schedule,msg)=>{
    ids.push(msg.id);if(ids.length===1)throw new Error("synthetic mail failure")
  }});
  await scheduler.configure(setup,"123456");
  calls.now=monday;await scheduler.tick();
  assert.match(scheduler.status.error,/retry/);
  const next=new BoardDigestScheduler(deps);
  await next.open("test.sqlite");
  await next.tick();assert.equal(ids.length,1);
  calls.now=new Date(+monday+5*60_000);await next.tick();
  assert.equal(ids.length,2);assert.equal(ids[0],ids[1]);assert.equal(calls.checks,1);
  assert.equal(next.status.error,"");
});
test("turning off a running check prevents its queued email",async t=>{
  const started=Promise.withResolvers(),hold=Promise.withResolvers();
  const {scheduler,calls}=await fixture(t,{check:()=>{started.resolve();return hold.promise}});
  await scheduler.configure(setup,"123456");
  calls.now=monday;const pending=scheduler.tick();await started.promise;
  await scheduler.configure({...setup,enabled:false});hold.resolve(batch);await pending;
  assert.deepEqual(calls.messages,[]);
});
test("only unique HTTPS openings are eligible",()=>{
  assert.deepEqual(uniqueOpenings([job,{...job,url:job.url+"?utm_source=jobs"},{...job,url:"javascript:bad"},
    {...job,url:"https://user:pwd@example.com"},{...job,url:"http://example.com"}]),[job]);
});
test("a legacy schedule is paused and stripped of its previous credentials and queue before any requests",async t=>{
  const {profile,scheduler,deps,calls}=await fixture(t);
  await scheduler.configure(setup,"123456");
  const file=path.join(profile,(await readdir(profile))[0]);
  const legacy={schedule:{...setup,smtp:{host:"old.example.org"}},credential:"old-password",pending:[{digest:{id:"old-job"}}]};
  await writeFile(file,deps.protect(JSON.stringify(legacy)));
  await scheduler.open("test.sqlite");
  assert.deepEqual(scheduler.status.schedule,{...setup,enabled:false});
  assert.equal(scheduler.status.verified,false);
  assert.doesNotMatch(deps.reveal(await readFile(file,"utf8")),/old-password|old-job|old.example/);
  await assert.rejects(scheduler.configure(setup,"123456"),/code/);
  calls.now=monday;await scheduler.tick();
  assert.equal(calls.checks,0);assert.equal(calls.messages.length,0);
  await scheduler.requestCode(setup.email);
  await scheduler.configure(setup,"123456");
  await scheduler.configure({...setup, time:"12:30"});
  assert.equal(calls.verified,2);
});
test("verification is bound to the recipient and workspace, and expired access pauses checks",async t=>{
  const {scheduler,calls}=await fixture(t,{send:async()=>{throw new DeliveryError(401,"expired")}});
  await assert.rejects(scheduler.configure({...setup,email:"other@example.org"},"123456"),/code/);
  await scheduler.open("another.sqlite");
  await assert.rejects(scheduler.configure(setup,"123456"),/code/);
  await scheduler.requestCode(setup.email);
  await scheduler.configure(setup,"123456");
  calls.now=monday;await scheduler.tick();
  assert.equal(scheduler.status.verified,false);assert.equal(scheduler.enabled,false);
  assert.match(scheduler.status.error,/Verify/);
});
