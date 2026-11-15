import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";

// Invoked by the isolated API integration fixture. Session values remain in
// process memory and never appear in logs or committed files.
const fixture=JSON.parse(process.env.REPORT_BROWSER_FIXTURE);
const profile=await mkdtemp("/tmp/completion-ui-");
const browser=spawn("/repl/tools/bin/chromium",["--headless","--no-sandbox","--disable-dev-shm-usage","--remote-debugging-port=0",`--user-data-dir=${profile}`,"about:blank"]);
let socket;
try {
  const endpoint=await new Promise(resolve=>browser.stderr.on("data",data=>{const m=String(data).match(/DevTools listening on (ws:\/\/\S+)/);if(m)resolve(m[1]);}));
  socket=new WebSocket(endpoint);await once(socket,"open");let seq=0;const pending=new Map();
  socket.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){pending.get(m.id)?.(m.result);pending.delete(m.id);}};
  const send=(method,params={},sessionId)=>new Promise(resolve=>{const id=++seq;pending.set(id,resolve);socket.send(JSON.stringify({id,method,params,sessionId}));});
  const {targetId}=await send("Target.createTarget",{url:"about:blank"});
  const {sessionId}=await send("Target.attachToTarget",{targetId,flatten:true});
  const page=(method,params)=>send(method,params,sessionId);
  const evaluate=async expression=>{const r=await page("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});assert.ok(!r.exceptionDetails,"Browser evaluation failed");return r.result.value;};
  const until=async expression=>{for(let i=0;i<250;i++){if(await evaluate(`Boolean(${expression})`))return;await new Promise(r=>setTimeout(r,100));}throw Error(`Timed out: ${expression}\n${await evaluate("document.body.innerText")}`);};
  const click=async id=>{await until(`document.querySelector('[data-testid="${id}"]')&&!document.querySelector('[data-testid="${id}"]').disabled`);await evaluate(`document.querySelector('[data-testid="${id}"]').click()`);};
  await page("Page.enable");
  await page("Emulation.setDeviceMetricsOverride",{width:1280,height:1000,deviceScaleFactor:1,mobile:false});
  await page("Page.addScriptToEvaluateOnNewDocument",{source:`localStorage.setItem('ceeda_session',${JSON.stringify(JSON.stringify(fixture.tech))});`});
  const url=`http://127.0.0.1:80/quick-repairs/${fixture.jobId}?tenant=${fixture.tech.tenantSlug}`;
  await page("Page.navigate",{url});
  await until(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent.includes('Job Completion Report'))`);
  await evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Job Completion Report')).click()`);
  await until(`document.querySelector('[data-testid="button-generate-report"]')`);
  assert.ok(!(await evaluate("document.body.innerText")).match(/Suggest professional wording|Record voice note|Transcribe/));
  // All edits go through the real API and existing session middleware.
  await evaluate(`(()=>{const e=document.querySelector('[data-testid="input-comments"]')||document.querySelector('textarea[maxlength="10000"]');if(!e)throw Error('Comments field missing');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'Completed oil and filter replacement. Verified oil level and checked for leaks.');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click("button-save-draft");
  await until(`document.body.innerText.includes('All changes saved')`);
  await new Promise(r=>setTimeout(r,400));
  const desktop=await page("Page.captureScreenshot",{format:"png"});await writeFile("/tmp/ceeda-report-desktop.png",Buffer.from(desktop.data,"base64"));
  await page("Emulation.setDeviceMetricsOverride",{width:402,height:874,deviceScaleFactor:1,mobile:true});
  await new Promise(r=>setTimeout(r,400));
  const bounds=await evaluate(`(()=>{const r=document.querySelector('[role="dialog"]').getBoundingClientRect();return {x:r.x,right:r.right,width:innerWidth};})()`);
  assert.ok(bounds.x>=-1&&bounds.right<=bounds.width+1,"Report fits mobile viewport");
  const mobile=await page("Page.captureScreenshot",{format:"png"});await writeFile("/tmp/ceeda-report-mobile.png",Buffer.from(mobile.data,"base64"));
  await click("button-generate-report");
  await until(`document.querySelector('[data-testid="iframe-pdf-preview"]')`);
  await click("checkbox-confirm-preview");await click("button-submit-report");
  await until(`!document.querySelector('[role="dialog"]')`);
  // Switch to a real manager session and reload; the report must appear for review.
  await page("Page.addScriptToEvaluateOnNewDocument",{source:`localStorage.setItem('ceeda_session',${JSON.stringify(JSON.stringify(fixture.admin))});`});
  await page("Emulation.setDeviceMetricsOverride",{width:1280,height:1000,deviceScaleFactor:1,mobile:false});
  await page("Page.navigate",{url});
  await until(`Array.from(document.querySelectorAll('[role="tab"]')).some(b=>b.textContent==='Job Report')`);
  await evaluate(`Array.from(document.querySelectorAll('[role="tab"]')).find(b=>b.textContent==='Job Report').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))`);
  await until(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent.includes('Job Completion Report'))`);
  await evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Job Completion Report')).click()`);
  await click("button-approve");
  await until(`document.querySelector('[data-testid="status-report"]')?.textContent==='Approved'`);
  // Preview may be explicitly enabled for real sends. Never click Send for fixture recipients.
  await until(`document.querySelector('[data-testid="button-share-email"]')&&!document.querySelector('[data-testid="button-share-email"]').disabled`);
  const openJobTab=async id=>{
    await page("Page.navigate",{url:`http://127.0.0.1:80/jobs/${id}?tenant=${fixture.admin.tenantSlug}`});
    await until(`Array.from(document.querySelectorAll('[role="tab"]')).some(b=>b.textContent==='Job Report')`);
    await evaluate(`Array.from(document.querySelectorAll('[role="tab"]')).find(b=>b.textContent==='Job Report').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))`);
  };
  await openJobTab(fixture.reviewJobId);
  await click("button-approve");
  await until(`document.querySelector('[data-testid="report-already-approved"]')`);
  assert.equal(await evaluate(`!!document.querySelector('[role="dialog"]')`),false,"Report is inline, not a dialog");
  assert.equal(await evaluate(`!!document.querySelector('textarea[placeholder="Add a report, comment, or observation…"]')`),false,"Legacy report editor was replaced");
  assert.equal(await evaluate(`!!document.querySelector('[data-testid="button-approve"]')`),false,"Approved reports cannot be approved twice");
  const approvedShot=await page("Page.captureScreenshot",{format:"png"});await writeFile("/tmp/ceeda-inline-approved-report.png",Buffer.from(approvedShot.data,"base64"));
  await openJobTab(fixture.emptyJobId);
  await click("button-start-report");
  await until(`document.querySelector('[data-testid="input-comments"]')`);
  await evaluate(`(()=>{const e=document.querySelector('[data-testid="input-comments"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'Admin filled this report without an assigned technician.');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  for (const key of ["inspections","findings","photos","comments"]) {
    await click(`report-show-${key}`);
    assert.equal(await evaluate(`document.querySelector('[data-testid="report-show-${key}"]').closest('section').dataset.testid`), `section-${key}`, "Visibility checkbox belongs to its section header");
    assert.equal(await evaluate(`document.querySelector('[data-testid="section-${key}-content"]').getClientRects().length`), 0, "Unchecked section collapses");
    await click(`report-show-${key}`);
    assert.equal(await evaluate(`document.querySelector('[data-testid="section-${key}-content"]').getClientRects().length > 0`), true, "Checked section expands");
    await click(`report-show-${key}`);
    assert.equal(await evaluate(`document.querySelector('[data-testid="report-show-${key}"]').getAttribute('aria-checked')`),"false");
  }
  await click("button-save-draft");
  await until(`document.body.innerText.includes('All changes saved')`);
  await openJobTab(fixture.emptyJobId);
  await until(`document.querySelector('[data-testid="input-comments"]')?.value==='Admin filled this report without an assigned technician.'`);
  for (const key of ["inspections","findings","photos","comments"]) {
    assert.equal(await evaluate(`document.querySelector('[data-testid="report-show-${key}"]').getAttribute('aria-checked')`),"false","Visibility persists after reload");
    assert.equal(await evaluate(`document.querySelector('[data-testid="section-${key}-content"]').getClientRects().length`), 0, "Collapsed state persists after reload");
  }
  console.log("PASS all four visibility checkboxes persist without deleting internal comments.");
  console.log("PASS inline Admin report: review technician submission, approve, approved badge/read-only state, fill unassigned job and retain draft after reload.");
  console.log("PASS real-session browser: technician draft edit/save, desktop/mobile, PDF preview, submit, Admin approval and sharing availability; no provider send, voice or AI UI.");
} finally {
  if(socket)socket.close();browser.kill("SIGTERM");
  await new Promise(r=>setTimeout(r,300));await rm(profile,{recursive:true,force:true,maxRetries:3});
}
