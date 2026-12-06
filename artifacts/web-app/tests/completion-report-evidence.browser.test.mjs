import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";

// Photo evidence upload resilience. Invoked by the isolated API integration fixture. Session values remain in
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
  await page("Page.addScriptToEvaluateOnNewDocument",{source:`localStorage.setItem('ceeda_session',${JSON.stringify(JSON.stringify(fixture.admin))});`});
  const tab=async name=>evaluate(`Array.from(document.querySelectorAll('[role="tab"]')).find(b=>b.textContent===${JSON.stringify(name)}).dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))`);
  const openJobTab=async id=>{
    await page("Page.navigate",{url:`http://127.0.0.1:80/jobs/${id}?tenant=${fixture.admin.tenantSlug}`});
    await until(`Array.from(document.querySelectorAll('[role="tab"]')).some(b=>b.textContent==='Job Report')`);
    await tab("Job Report");
  };
  // Evidence uploads in the Photos section. Only browser-side faults are injected;
  // the API and signed storage uploads are real. The fixture customer is never messaged.
  await openJobTab(fixture.evidenceJobId);
  await click("button-start-report");
  await until(`document.querySelector('[data-testid="section-photos"]')`);
  const installUploadFaults=()=>evaluate(`(()=>{
    const original=window.fetch.bind(window);
    Object.assign(window,{uploadFault:null,storagePuts:0,confirms:0,uploadHeld:false});
    window.fetch=async (...args)=>{
      const url=String(args[0]),method=args[1]?.method;
      if(method==='PUT'&&url.startsWith('https://')&&!url.includes('/api/')){
        window.storagePuts++;
        if(window.uploadFault==='offline')throw new TypeError('Simulated upload interrupted');
        if(window.uploadFault==='hold'){window.uploadHeld=true;await new Promise(resolve=>window.releaseUpload=resolve);}
        return original(...args);
      }
      if(method==='POST'&&/\\/assets\\/[^/]+\\/confirm/.test(url)){
        window.confirms++;
        const response=await original(...args);
        if(window.uploadFault==='drop-confirm'){window.uploadFault=null;throw new TypeError('Simulated confirmation lost');}
        return response;
      }
      return original(...args);
    };
  })()`);
  const pickPhoto=()=>evaluate(`(async()=>{
    const c=document.createElement('canvas');c.width=64;c.height=48;const g=c.getContext('2d');g.fillStyle='#1d4ed8';g.fillRect(0,0,64,48);
    const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',0.9));
    const dt=new DataTransfer();dt.items.add(new File([blob],'evidence.jpg',{type:'image/jpeg'}));
    const input=document.querySelector('[data-testid="input-gallery"]');input.files=dt.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  const photoCards=()=>evaluate(`document.querySelectorAll('[data-testid^="card-photo-"]').length`);
  const uploadIdle=`!document.querySelector('[data-testid="button-upload-photo"]').disabled&&!document.body.innerText.includes('Uploading')`;
  const evidenceServer=()=>evaluate(`fetch('/api/job-reports/job/${fixture.evidenceJobId}?tenant=${fixture.admin.tenantSlug}').then(r=>r.json()).then(e=>e.report)`);
  await installUploadFaults();
  // Existing evidence that every later failure must leave intact.
  await pickPhoto();
  await until(`document.querySelectorAll('[data-testid^="card-photo-"]').length===1&&document.querySelector('[data-testid="card-photo-0"] img')`);
  await until(uploadIdle);
  await click("button-save-draft");
  await until(`document.body.innerText.includes('All changes saved')`);
  const existing=await evidenceServer();
  assert.equal(existing.body.photos.length,1);
  // Interrupted signed upload: clear error, nothing attached, existing photo stays.
  await evaluate(`window.uploadFault='offline'`);
  await pickPhoto();
  await until(`document.body.innerText.includes('Upload was interrupted')`);
  await until(uploadIdle);
  assert.equal(await photoCards(),1,"Interrupted upload attaches nothing");
  assert.equal(await evaluate(`!!document.querySelector('[data-testid="card-photo-0"] img')`),true,"Existing photo still displays");
  // Upload succeeds but the confirmation response is lost; the client re-confirms the same asset.
  await evaluate(`window.uploadFault='drop-confirm';window.confirms=0`);
  await pickPhoto();
  await until(`document.querySelectorAll('[data-testid^="card-photo-"]').length===2`);
  await until(uploadIdle);
  assert.equal(await evaluate(`window.confirms`),2,"Lost confirmation is retried once for the same asset");
  await new Promise(r=>setTimeout(r,1500));
  assert.equal(await photoCards(),2,"Retry attaches exactly one photo");
  await click("button-save-draft");
  await until(`document.body.innerText.includes('All changes saved')`);
  const afterRetry=await evidenceServer();
  assert.equal(afterRetry.body.photos.length,2);
  assert.equal(new Set(afterRetry.body.photos.map(p=>p.asset_id)).size,2,"No duplicate evidence attached");
  assert.equal(afterRetry.body.photos[0].asset_id,existing.body.photos[0].asset_id,"Existing evidence kept first");
  // Leave the report while the signed upload is in flight.
  await evaluate(`window.uploadFault='hold';window.uploadHeld=false;window.confirms=0`);
  await pickPhoto();
  await until(`window.uploadHeld`);
  await evaluate(`history.pushState(null,'','/jobs');window.dispatchEvent(new PopStateEvent('popstate'))`);
  await until(`!document.querySelector('[data-testid="section-photos"]')`);
  await evaluate(`window.uploadFault=null;window.releaseUpload()`);
  await new Promise(r=>setTimeout(r,1500));
  assert.equal(await evaluate(`window.confirms`),0,"Abandoned upload is never confirmed");
  await evaluate(`history.pushState(null,'','/jobs/${fixture.evidenceJobId}?tenant=${fixture.admin.tenantSlug}');window.dispatchEvent(new PopStateEvent('popstate'))`);
  await until(`Array.from(document.querySelectorAll('[role="tab"]')).some(b=>b.textContent==='Job Report')`);
  await tab("Job Report");
  await until(`document.querySelectorAll('[data-testid^="card-photo-"]').length===2&&document.querySelectorAll('[data-testid^="card-photo-"] img').length===2`);
  assert.deepEqual((await evidenceServer()).body,afterRetry.body,"Leaving during upload changes nothing on the server");
  assert.equal(await evaluate(`document.body.innerText.includes('Unsaved changes')`),false);
  console.log("PASS report evidence uploads: interrupted upload, lost confirmation retry without duplicates, leaving mid-upload, existing photos intact.");
} finally {
  if(socket)socket.close();browser.kill("SIGTERM");
  await new Promise(r=>setTimeout(r,300));await rm(profile,{recursive:true,force:true,maxRetries:3});
}
