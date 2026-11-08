import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";

test("booking dialog accepts typing in customer fields and nested search", {timeout: 60000}, async () => {
  const profile = await mkdtemp("/tmp/booking-input-");
  const browser = spawn("/repl/tools/bin/chromium", ["--headless", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"]);
  let socket;
  try {
    const endpoint = await new Promise(resolve => browser.stderr.on("data", chunk => {
      const match = String(chunk).match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) resolve(match[1]);
    }));
    socket = new WebSocket(endpoint); await once(socket, "open");
    let seq = 0; const pending = new Map();
    socket.onmessage = event => { const m = JSON.parse(event.data); if(m.id) { pending.get(m.id)(m.result); pending.delete(m.id); } };
    const send = (method, params = {}, sessionId) => new Promise(resolve => { const id = ++seq; pending.set(id, resolve); socket.send(JSON.stringify({id,method,params,sessionId})); });
    const {targetId} = await send("Target.createTarget", {url:"about:blank"});
    const {sessionId} = await send("Target.attachToTarget", {targetId,flatten:true});
    const page = (method, params) => send(method,params,sessionId);
    const evaluate = async expression => {
      const r = await page("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
      assert.ok(!r.exceptionDetails, JSON.stringify(r.exceptionDetails));
      return r.result.value;
    };
    const until = async expression => {
      for(let i=0;i<100;i++){if(await evaluate(`Boolean(${expression})`))return;await new Promise(r=>setTimeout(r,100));}
      throw Error(`Timed out: ${expression}`);
    };
    const clickInput = async selector => {
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
      await new Promise(r => setTimeout(r, 350));
      const point = await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      await page("Input.dispatchMouseEvent", {type:"mousePressed",...point,button:"left",clickCount:1});
      await page("Input.dispatchMouseEvent", {type:"mouseReleased",...point,button:"left",clickCount:1});
    };
    await page("Page.enable");
    const mobile = process.env.BOOKING_TEST_MOBILE === "1";
    await page("Emulation.setDeviceMetricsOverride", {width:mobile ? 390 : 1280,height:mobile ? 844 : 900,deviceScaleFactor:1,mobile});
    await page("Page.addScriptToEvaluateOnNewDocument", {source: `(() => {
      const original = window.fetch.bind(window);
      window.fetch = (input, options) => {
        const url = String(typeof input === 'string' ? input : input.url);
        if (/\\/api\\/clients\\?/.test(url)) return Promise.resolve(new Response(JSON.stringify({data: [{id:'fictional-customer',name:'Typing Customer',phone:'000'}]}), {headers:{'Content-Type':'application/json'}}));
        if (/\\/api\\/vehicles\\?/.test(url)) return Promise.resolve(new Response(JSON.stringify({data: []}), {headers:{'Content-Type':'application/json'}}));
        return original(input, options);
      };
    })()`});
    await page("Page.navigate",{url:"http://localhost:80/bookings"});
    await until("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.includes('New booking'))");
    await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='List').click()");
    await until("document.querySelector('input[placeholder=\"Search bookings…\"]')");
    await clickInput('input[placeholder="Search bookings…"]');
    for (const key of "Booking search") {
      await page("Input.dispatchKeyEvent", {type:"keyDown",key,text:key});
      await page("Input.dispatchKeyEvent", {type:"keyUp",key});
    }
    assert.equal(await evaluate("document.querySelector('input[placeholder=\"Search bookings…\"]').value"), "Booking search");
    await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('New booking')).click()");
    await until("document.querySelector('[role=dialog]')");
    await evaluate("Array.from(document.querySelectorAll('[role=dialog] button')).find(b=>b.textContent.includes('Job Card')).click()");
    await until("Array.from(document.querySelectorAll('[role=dialog] button')).some(b=>b.textContent.includes('New Customer'))");
    await until("Array.from(document.querySelectorAll('[role=combobox]')).some(b=>b.textContent.includes('Search customer'))");
    await evaluate("Array.from(document.querySelectorAll('[role=combobox]')).find(b=>b.textContent.includes('Search customer')).setAttribute('data-booking-customer','true')");
    await clickInput('[data-booking-customer]');
    await until("document.querySelector('input[placeholder=\"Search by name or phone…\"]')");
    await clickInput('input[placeholder="Search by name or phone…"]');
    await page("Input.insertText",{text:"Typing"});
    assert.equal(await evaluate("document.querySelector('input[placeholder=\"Search by name or phone…\"]').value"), "Typing");
    await evaluate("Array.from(document.querySelectorAll('[cmdk-item]')).find(b=>b.textContent.includes('Typing Customer')).click()");
    await until("!document.querySelector('input[placeholder=\"Search by name or phone…\"]')");
    await new Promise(r => setTimeout(r, 300));
    await evaluate("Array.from(document.querySelectorAll('[role=dialog] button')).find(b=>b.textContent.includes('New Customer')).click()");
    await until("document.querySelector('input[placeholder=\"e.g. Ahmed Al Maktoum\"]') || document.querySelector('input[placeholder*=\"Ahmed\"]')");
    const nameSelector = 'input[placeholder*="Ahmed"]';
    await clickInput(nameSelector);
    await page("Input.insertText",{text:"Typing test"});
    assert.equal(await evaluate(`document.querySelector('${nameSelector}').value`), "Typing test");
    await evaluate("Array.from(document.querySelectorAll('[role=combobox]')).find(b=>b.textContent.includes('Select make')).click()");
    await until("document.querySelector('input[placeholder=\"Search make…\"]')");
    await clickInput('input[placeholder="Search make…"]');
    await page("Input.insertText",{text:"Toyota"});
    assert.equal(await evaluate("document.querySelector('input[placeholder=\"Search make…\"]').value"), "Toyota");
    await evaluate("Array.from(document.querySelectorAll('[cmdk-item]')).find(b=>b.textContent.includes('Toyota')).click()");
    await until("!document.querySelector('input[placeholder=\"Search make…\"]')");
    await new Promise(r => setTimeout(r, 300));
    await clickInput(nameSelector);
    await page("Input.insertText",{text:" continued"});
    assert.equal(await evaluate(`document.querySelector('${nameSelector}').value`), "Typing test continued");
    await evaluate("Array.from(document.querySelectorAll('[role=dialog] button')).find(b=>b.textContent.trim()==='Close').click()");
    await until("!document.querySelector('[role=dialog]')");
    await new Promise(r=>setTimeout(r,300));
    await clickInput('input[placeholder="Search bookings…"]');
    await page("Input.dispatchKeyEvent", {type:"keyDown",key:"!",text:"!"});
    await page("Input.dispatchKeyEvent", {type:"keyUp",key:"!"});
    const resumedSearch = await evaluate("document.querySelector('input[placeholder=\"Search bookings…\"]').value");
    assert.equal(resumedSearch.replace("!", ""), "Booking search");
    assert.ok(resumedSearch.includes("!"));
    assert.notEqual(await evaluate("document.body.style.pointerEvents"), "none");
  } finally { socket?.close(); browser.kill(); await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}); }
});
