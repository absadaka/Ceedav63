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
  socket.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){pending.get(m.id)?.(m);pending.delete(m.id);}};
  const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
    const id=++seq;
    const timeout=setTimeout(()=>{pending.delete(id);reject(Error(`Browser command timed out: ${method}`));},30000);
    pending.set(id,m=>{clearTimeout(timeout);m.error?reject(Error(`${method}: ${m.error.message}`)):resolve(m.result);});
    socket.send(JSON.stringify({id,method,params,sessionId}));
  });
  const {targetId}=await send("Target.createTarget",{url:"about:blank"});
  let {sessionId}=await send("Target.attachToTarget",{targetId,flatten:true});
  const page=(method,params)=>send(method,params,sessionId);
  const evaluate=async expression=>{const r=await page("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});assert.ok(!r.exceptionDetails,"Browser evaluation failed");return r.result.value;};
  const until=async expression=>{for(let i=0;i<250;i++){if(await evaluate(`Boolean(${expression})`))return;await new Promise(r=>setTimeout(r,100));}throw Error(`Timed out: ${expression}\n${await evaluate("document.body.innerText")}`);};
  const click=async id=>{await until(`document.querySelector('[data-testid="${id}"]')&&!document.querySelector('[data-testid="${id}"]').disabled`);await evaluate(`document.querySelector('[data-testid="${id}"]').click()`);};
  await page("Page.enable");
  await page("Emulation.setDeviceMetricsOverride",{width:1280,height:1000,deviceScaleFactor:1,mobile:false});
  await page("Page.addScriptToEvaluateOnNewDocument",{source:`localStorage.setItem('ceeda_session',${JSON.stringify(JSON.stringify(fixture.tech))});`});
  // Express no longer has completion reports; the technician completes an
  // in-progress Job Card, which opens the completion report dialog.
  const url=`http://127.0.0.1:80/jobs/${fixture.jobId}?tenant=${fixture.tech.tenantSlug}`;
  await page("Page.navigate",{url});
  await click("button-job-completed");
  await click("button-start-report");
  await until(`document.querySelector('[role="dialog"]')&&document.querySelector('[data-testid="button-generate-report"]')`);
  assert.ok(!(await evaluate("document.body.innerText")).match(/Suggest professional wording|Record voice note|Transcribe/));
  // All edits go through the real API and existing session middleware.
  await evaluate(`(()=>{const e=document.querySelector('[data-testid="input-comments"]')||document.querySelector('textarea[maxlength="10000"]');if(!e)throw Error('Comments field missing');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'Completed oil and filter replacement. Verified oil level and checked for leaks.');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  // A Job Card without an approved quotation starts with no tasks; record the work performed.
  await evaluate(`(()=>{const e=document.querySelector('[data-testid="input-new-task"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Engine oil and filter replacement');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click("button-add-task");
  await until(`document.querySelector('[data-testid="row-task-0"]')`);
  await page("Network.enable");
  await page("Network.emulateNetworkConditions",{offline:true,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await click("button-save-draft");
  await until(`document.body.innerText.includes('Unsaved changes') && !document.querySelector('[data-testid="button-save-draft"]').disabled`);
  await evaluate(`window.confirm=()=>false`);
  await click("button-close-report");
  assert.equal(await evaluate(`!!document.querySelector('[role="dialog"]')`),true,"Cancelling dirty dialog close retains draft");
  assert.equal(await evaluate(`(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;})()`),true,"Dirty dialog warns before navigation");
  await page("Network.emulateNetworkConditions",{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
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
  // Surface the actual server rejection instead of timing out waiting for a
  // dialog to close. Only status/error fields are retained, never session data.
  await evaluate(`(()=>{
    const original=window.fetch.bind(window);
    window.reportSubmission=null;
    window.fetch=async (...args)=>{
      const response=await original(...args);
      if(String(args[0]).includes('/api/job-reports/')&&String(args[0]).includes('/action')&&args[1]?.method==='POST'){
        const result=await response.clone().json();
        window.reportSubmission={ok:response.ok,status:result.report?.status,error:result.error};
      }
      return response;
    };
  })()`);
  await click("checkbox-confirm-preview");await click("button-submit-report");
  await until(`window.reportSubmission!==null`);
  assert.deepEqual(await evaluate(`window.reportSubmission`),{ok:true,status:"submitted"},"Technician submission succeeds");
  await until(`!document.querySelector('[role="dialog"]')`);
  console.error("PASS technician Job Card submission, offline save, mobile layout and PDF preview.");
  // Switch to a real manager session and reload; the report must appear for review.
  await page("Page.addScriptToEvaluateOnNewDocument",{source:`localStorage.setItem('ceeda_session',${JSON.stringify(JSON.stringify(fixture.admin))});`});
  await page("Emulation.setDeviceMetricsOverride",{width:1280,height:1000,deviceScaleFactor:1,mobile:false});
  await page("Page.navigate",{url});
  await until(`Array.from(document.querySelectorAll('[role="tab"]')).some(b=>b.textContent==='Job Report')`);
  await evaluate(`Array.from(document.querySelectorAll('[role="tab"]')).find(b=>b.textContent==='Job Report').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))`);
  // Managers review the submitted report inline in the Job Report tab.
  assert.equal(await evaluate(`!!document.querySelector('[role="dialog"]')`),false,"Manager review is inline");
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
  const edit=async text=>evaluate(`(()=>{const e=document.querySelector('[data-testid="input-comments"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const comment=()=>evaluate(`document.querySelector('[data-testid="input-comments"]')?.value`);
  const tab=async name=>evaluate(`Array.from(document.querySelectorAll('[role="tab"]')).find(b=>b.textContent===${JSON.stringify(name)}).dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))`);
  const otherTab=await evaluate(`Array.from(document.querySelectorAll('[role="tab"]')).find(b=>b.textContent!=='Job Report').textContent`);
  const readServer=()=>evaluate(`fetch('/api/job-reports/job/${fixture.emptyJobId}?tenant=${fixture.admin.tenantSlug}').then(r=>r.json()).then(e=>e.report)`);
  // Intercept only fixture report PUTs. Reads and unrelated traffic remain real.
  // "hold" commits on the server but delays the response; "drop" loses it.
  const installFaults=()=>evaluate(`(()=>{
    // Reinstalling must not wrap an earlier fault handler: two "hold"
    // wrappers would each wait for a release and strand the same request.
    const original=window.reportOriginalFetch??=window.fetch.bind(window);
    window.reportFault=null;window.reportWrites=0;window.reportHeld=false;
    window.fetch=async (...args)=>{
      if(String(args[0]).includes('/api/job-reports/')&&args[1]?.method==='PUT'){
        window.reportWrites++;
        if(window.reportFault==='offline')throw new TypeError('Simulated connection interrupted');
        const response=await original(...args);
        if(window.reportFault==='drop')throw new TypeError('Simulated acknowledgement lost');
        if(window.reportFault==='hold'){window.reportHeld=true;await new Promise(resolve=>window.releaseReport=resolve);}
        return response;
      }
      return original(...args);
    };
  })()`);
  await installFaults();
  const beforeOffline=await readServer();
  await evaluate(`window.reportFault='offline'`);
  await edit("Recover this draft after the network drops.");
  await click("button-save-draft");
  await until(`window.reportWrites===1 && !document.querySelector('[data-testid="button-save-draft"]').disabled`);
  assert.equal(await comment(),"Recover this draft after the network drops.");
  assert.deepEqual(await readServer(),beforeOffline,"Failed request leaves server untouched");
  // Route navigation unmounts the editor; session recovery must restore the body.
  await evaluate(`history.pushState(null,'','/jobs');window.dispatchEvent(new PopStateEvent('popstate'))`);
  await until(`!document.querySelector('[data-testid="input-comments"]')`);
  await openJobTab(fixture.emptyJobId);
  await until(`document.querySelector('[data-testid="input-comments"]')?.value==='Recover this draft after the network drops.'`);
  await click("button-save-draft");
  await until(`document.body.innerText.includes('All changes saved')`);
  assert.equal((await readServer()).body.comments,"Recover this draft after the network drops.");

  // Switching job tabs before autosave fires must not lose the draft.
  await edit("Draft survives a job tab switch.");
  await tab(otherTab);
  await until(`document.querySelector('[data-testid="input-comments"]').closest('[role="tabpanel"]').dataset.state==='inactive'`);
  await tab("Job Report");
  await until(`document.querySelector('[data-testid="input-comments"]')?.value==='Draft survives a job tab switch.'`);
  await click("button-save-draft");
  await until(`document.body.innerText.includes('All changes saved')`);

  // Type again while autosave is in flight, then switch to another job tab.
  await installFaults();await evaluate(`window.reportFault='hold'`);
  await edit("First autosave body.");
  await until(`window.reportHeld`);
  await edit("Newer edits while autosave is in flight.");
  await tab(otherTab);
  await evaluate(`window.reportFault=null;window.releaseReport()`);
  await tab("Job Report");
  await until(`document.querySelector('[data-testid="input-comments"]')?.value==='Newer edits while autosave is in flight.'`);
  await until(`!document.querySelector('[data-testid="button-save-draft"]').disabled`);
  await click("button-save-draft");
  await until(`document.body.innerText.includes('All changes saved')`);
  assert.equal((await readServer()).body.comments,"Newer edits while autosave is in flight.");
  assert.equal(await comment(),"Newer edits while autosave is in flight.");

  // Unlike job tabs, route navigation really unmounts the editor. The
  // acknowledgement must advance the persisted draft, not just a dead ref.
  await evaluate(`window.reportHeld=false;window.reportFault='hold'`);
  await edit("Autosave before leaving the page.");
  await until(`window.reportHeld`);
  await edit("Newer edits recover after leaving during autosave.");
  await evaluate(`history.pushState(null,'','/jobs');window.dispatchEvent(new PopStateEvent('popstate'))`);
  await until(`!document.querySelector('[data-testid="input-comments"]')`);
  await evaluate(`window.reportFault=null;window.releaseReport()`);
  const acknowledged=await readServer();
  await until(`Object.keys(sessionStorage).some(key=>{
    if(!key.includes('completion-report-draft'))return false;
    const draft=JSON.parse(sessionStorage.getItem(key));
    return draft.reportId===${JSON.stringify(acknowledged.id)}&&draft.revision===${acknowledged.revision};
  })`);
  await openJobTab(fixture.emptyJobId);
  await until(`document.querySelector('[data-testid="input-comments"]')?.value==='Newer edits recover after leaving during autosave.'`);
  assert.equal(await evaluate(`!!document.querySelector('[data-testid="button-reload-conflict"]')`),false);
  await click("button-save-draft");
  await until(`document.body.innerText.includes('All changes saved')`);
  assert.equal((await readServer()).body.comments,"Newer edits recover after leaving during autosave.");
  await installFaults();

  // Reopen BEFORE acknowledgement as well, with the same body as the request.
  // The old mount must not delete the reopened editor's revision handoff.
  await evaluate(`window.reportFault='hold'`);
  await edit("Reopened before the acknowledgement.");
  await until(`window.reportHeld`);
  await evaluate(`history.pushState(null,'','/jobs');window.dispatchEvent(new PopStateEvent('popstate'))`);
  await until(`!document.querySelector('[data-testid="input-comments"]')`);
  // SPA navigation preserves the held request and its release callback.
  await evaluate(`history.pushState(null,'','/jobs/${fixture.emptyJobId}?tenant=${fixture.admin.tenantSlug}');window.dispatchEvent(new PopStateEvent('popstate'))`);
  await until(`Array.from(document.querySelectorAll('[role="tab"]')).some(b=>b.textContent==='Job Report')`);
  await tab("Job Report");
  await until(`document.querySelector('[data-testid="input-comments"]')?.value==='Reopened before the acknowledgement.'`);
  await evaluate(`window.reportFault=null;window.releaseReport()`);
  await until(`document.body.innerText.includes('All changes saved')`);
  await edit("New edit after reopening before acknowledgement.");
  await click("button-save-draft");
  await until(`document.body.innerText.includes('All changes saved')`);
  assert.equal((await readServer()).body.comments,"New edit after reopening before acknowledgement.");
  assert.equal(await evaluate(`!!document.querySelector('[data-testid="button-reload-conflict"]')`),false);

  // Server committed, but acknowledgement disappeared. Retry cannot overwrite it.
  await evaluate(`window.reportFault='drop'`);
  await edit("Committed despite a lost acknowledgement.");
  await click("button-save-draft");
  await until(`!document.querySelector('[data-testid="button-save-draft"]').disabled`);
  assert.equal((await readServer()).body.comments,"Committed despite a lost acknowledgement.");
  await evaluate(`window.reportFault=null`);
  await click("button-save-draft");
  await until(`document.querySelector('[data-testid="button-reload-conflict"]')`);
  await evaluate(`window.confirm=()=>false`);
  await click("button-reload-conflict");
  assert.equal(await comment(),"Committed despite a lost acknowledgement.","Cancelling conflict reload preserves draft");
  await evaluate(`window.confirm=()=>true`);
  await click("button-reload-conflict");
  await until(`!document.querySelector('[data-testid="button-reload-conflict"]')`);

  // Two independent browser documents hold the same revision.
  const firstSession=sessionId;
  const {browserContextId}=await send("Target.createBrowserContext");
  const secondTarget=await send("Target.createTarget",{url:"about:blank",browserContextId});
  ({sessionId}=await send("Target.attachToTarget",{targetId:secondTarget.targetId,flatten:true}));
  await page("Page.enable");
  await page("Page.addScriptToEvaluateOnNewDocument",{source:`localStorage.setItem('ceeda_session',${JSON.stringify(JSON.stringify(fixture.manager))});`});
  await openJobTab(fixture.emptyJobId);
  await until(`document.querySelector('[data-testid="input-comments"]')`);
  await edit("Second manager's unsaved competing draft.");
  const secondSession=sessionId;sessionId=firstSession;
  await edit("First manager's winning update.");
  await click("button-save-draft");
  await until(`document.body.innerText.includes('All changes saved')`);
  sessionId=secondSession;
  await click("button-save-draft");
  await until(`document.querySelector('[data-testid="button-reload-conflict"]')`);
  assert.equal(await comment(),"Second manager's unsaved competing draft.");
  const winning=await readServer();
  assert.equal(winning.body.comments,"First manager's winning update.");
  const writesAtConflict=winning.revision;
  await new Promise(r=>setTimeout(r,4500));
  assert.equal((await readServer()).revision,writesAtConflict,"Conflict stops autosave");
  await evaluate(`window.confirm=()=>true`);
  await openJobTab(fixture.emptyJobId);
  await until(`document.querySelector('[data-testid="input-comments"]')?.value==="Second manager's unsaved competing draft."`);
  await evaluate(`window.confirm=()=>true`);
  await click("button-reload-conflict");
  await until(`document.querySelector('[data-testid="input-comments"]')?.value==="First manager's winning update."`);
  console.log("PASS report resilience: interrupted request, lost acknowledgement, dirty route navigation, tab switches before/during autosave, concurrent managers, conflict cancellation and recovery.");
  console.log("PASS inline Admin report: review technician submission, approve, approved badge/read-only state, fill unassigned job and retain draft after reload.");
  console.log("PASS real-session browser: technician draft edit/save, desktop/mobile, PDF preview, submit, Admin approval and sharing availability; no provider send or voice UI.");
} finally {
  if(socket)socket.close();browser.kill("SIGTERM");
  await new Promise(r=>setTimeout(r,300));await rm(profile,{recursive:true,force:true,maxRetries:3});
}
