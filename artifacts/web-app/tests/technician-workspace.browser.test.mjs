import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
test("technician screens show two stages, unpriced editing, approval locks and read-only bookings", {timeout:60000},async()=>{
  const profile=await mkdtemp("/tmp/tech-ui-");
  const browser=spawn("/repl/tools/bin/chromium",["--headless","--no-sandbox","--disable-dev-shm-usage","--remote-debugging-port=0",`--user-data-dir=${profile}`,"about:blank"]);
  let socket;
  try{
    const endpoint=await new Promise(resolve=>browser.stderr.on("data",chunk=>{const m=String(chunk).match(/DevTools listening on (ws:\/\/\S+)/);if(m)resolve(m[1]);}));
    socket=new WebSocket(endpoint);await once(socket,"open");let seq=0;const pending=new Map();
    socket.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){pending.get(m.id)(m.result);pending.delete(m.id);}};
    const send=(method,params={},sessionId)=>new Promise(resolve=>{const id=++seq;pending.set(id,resolve);socket.send(JSON.stringify({id,method,params,sessionId}));});
    const {targetId}=await send("Target.createTarget",{url:"about:blank"});
    const {sessionId}=await send("Target.attachToTarget",{targetId,flatten:true});
    const page=(method,params)=>send(method,params,sessionId);
    const evaluate=async expression=>{const r=await page("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});assert.ok(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
    const until=async expression=>{for(let i=0;i<200;i++){if(await evaluate(`Boolean(${expression})`))return;await new Promise(r=>setTimeout(r,100));}throw Error(`Timed out: ${expression}\n${await evaluate("document.body.innerText")}`);};
    await page("Page.enable");
    await page("Emulation.setDeviceMetricsOverride",{width:1280,height:900,deviceScaleFactor:1,mobile:false});
    await page("Page.addScriptToEvaluateOnNewDocument",{source:`(()=>{
      localStorage.setItem('ceeda_session',JSON.stringify({sessionToken:'fictional-browser-test',tenantId:'fictional-tenant',tenantSlug:'demo-workshop',name:'Test Technician',role:'technician',email:'test@example.invalid'}));
      const job={id:'11111111-1111-4111-8111-111111111111',ref:'JC-TEST',status:'on_hold',technician_stage:'on_hold',client_name:'Customer Name',make:'Toyota',model:'Camry',plate_number:'TEST',customer_concern:'Brake noise'};
      window.__locked=false;window.__writes=[];
      window.fetch=async(input,options)=>{
        const url=new URL(typeof input==='string'?input:input.url,location.origin);
        const json=body=>Promise.resolve(new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}}));
        if(options?.method==='POST'){const body=JSON.parse(options.body);window.__writes.push({path:url.pathname,body});if(url.pathname.endsWith('/status')){job.status=body.status;job.technician_stage=body.status;}return json({job});}
        if(url.pathname==='/api/jobs')return json({data:[job],total:1});
        if(url.pathname.startsWith('/api/jobs/'))return json({job,inspection_locked:window.__locked,parts:[{id:'part1',description:'Brake pads',qty:'2'}],techNotes:[]});
        if(url.pathname==='/api/settings/catalog')return json({items:[{id:'22222222-2222-4222-8222-222222222222',name:'Oil change',type:'labour'}]});
        if(url.pathname==='/api/bookings')return json({rows:[{id:'booking',client_name:'Customer Name',vehicle_make:'Toyota',vehicle_model:'Camry',vehicle_plate:'TEST',notes:'Brake noise',scheduled_at:'2026-11-13T09:00:00Z',duration_minutes:60}]});
        return json({data:[],rows:[],user:{role:'technician'},unread:0});
      };
    })()`});
    await page("Page.navigate",{url:"http://localhost:80/jobs"});
    await until("document.body.innerText.includes('JC-TEST')");
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('main h2, section h2')).map(n=>n.textContent).filter(t=>['Inspection','Work Started'].includes(t))"),["Inspection","Work Started"]);
    assert.equal(await evaluate("Array.from(document.querySelectorAll('aside a')).some(a=>/Invoices|Quotations|Customers|Express/.test(a.textContent))"),false);
    await evaluate("Array.from(document.querySelectorAll('a')).find(a=>a.textContent.includes('JC-TEST')).click()");
    await until("document.querySelector('textarea[aria-label=\"Inspection note\"]')");
    assert.equal(await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Start the Work').disabled"),true);
    await evaluate("(()=>{const s=document.querySelector('select');s.value='22222222-2222-4222-8222-222222222222';s.dispatchEvent(new Event('change',{bubbles:true}));})()");
    await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Add service / part').click()");
    await until("window.__writes.length===1");
    const write=await evaluate("window.__writes[0].body");
    assert.equal(write.description,"Oil change");assert.equal("unit_price" in write,false);assert.equal("line_total" in write,false);
    await evaluate("window.__locked=true;window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'));");
    // Polling refreshes approval state without remounting the job.
    await until("document.body.innerText.includes('Inspection approved.')");
    assert.equal(await evaluate("!!document.querySelector('textarea[aria-label=\"Inspection note\"]')"),false);
    assert.equal(await evaluate("!!document.querySelector('input[aria-label=\"Service or part description\"]')"),false);
    await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Start the Work').click()");
    await until("document.body.innerText.includes('Return to Inspection')");
    await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Return to Inspection').click()");
    await until("document.querySelector('[role=dialog]')");
    assert.equal(await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Confirm return to Inspection').disabled"),true);
    await page("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape"});
    await page("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape"});
    await evaluate("Array.from(document.querySelectorAll('a')).find(a=>a.textContent==='Bookings').click()");
    await until("document.body.innerText.includes('Read-only appointments')");
    assert.equal(await evaluate("document.querySelectorAll('button').length>0 && Array.from(document.querySelectorAll('button')).some(b=>/New booking|Check.in|Edit booking/.test(b.textContent))"),false);
    assert.ok(await evaluate("document.body.innerText.includes('Customer Name') && document.body.innerText.includes('Brake noise')"));
    assert.equal(await evaluate("document.body.innerText.includes('This page couldn’t be loaded')"),false);
  }finally{socket?.close();const stopped=once(browser,"exit");browser.kill();await stopped;await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
});
