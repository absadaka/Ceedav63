import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";

// Browser-only fictional responses. The matching integration test exercises the
// real tenant-scoped API and write protection against isolated database fixtures.
test("Express Jobs owns Express navigation and old links open immutable history", { timeout: 90_000 }, async () => {
  const profile = await mkdtemp("/tmp/express-history-browser-");
  const browser = spawn("/repl/tools/bin/chromium", ["--headless", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  let socket;
  try {
    const endpoint = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Browser startup timeout")), 10_000);
      browser.once("error", reject);
      browser.stderr.on("data", chunk => { const match = String(chunk).match(/DevTools listening on (ws:\/\/\S+)/); if (match) { clearTimeout(timer); resolve(match[1]); } });
    });
    socket = new WebSocket(endpoint); await once(socket, "open");
    let sequence = 0;
    const pending = new Map(), errors = [];
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id) { const request = pending.get(message.id); pending.delete(message.id); message.error ? request.reject(Error(message.error.message)) : request.resolve(message.result); }
      else if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    };
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++sequence; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
    const jobId = "11111111-1111-4111-8111-111111111111";
    const job = { id: jobId, ref: "QR-HISTORY-BROWSER", type: "quick_repair", status: "in_progress", priority: "normal", created_at: "2020-01-01T12:00:00Z", client_name: "History customer", make: "Toyota", model: "Camry", plate_number: "HISTORY-01" };
    for (const role of ["owner", "technician"]) {
      const { targetId } = await send("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
      const page = (method, params) => send(method, params, sessionId);
      const evaluate = async expression => {
        const value = await page("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        assert.ok(!value.exceptionDetails, JSON.stringify(value.exceptionDetails)); return value.result.value;
      };
      const until = async expression => {
        for (let i = 0; i < 120; i++) { if (await evaluate(`Boolean(${expression})`)) return; await new Promise(resolve => setTimeout(resolve, 100)); }
        assert.fail(`${role}: ${expression}\n${await evaluate("document.body.innerText.slice(-1500)")}`);
      };
      await page("Runtime.enable"); await page("Page.enable");
      await page("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
        const role=${JSON.stringify(role)}, job=${JSON.stringify(job)};
        localStorage.setItem("ceeda_session",JSON.stringify({sessionToken:"fictional-browser-session",tenantId:"fixture",tenantSlug:"demo-workshop",name:"History tester",email:"history@example.invalid",role}));
        window.__writes=[];window.__reads=[];
        window.fetch=async(input,options={})=>{
          const url=new URL(typeof input==="string"?input:input.url,location.origin);
          window.__reads.push(url.pathname+url.search);
          if(url.pathname.startsWith("/api/")&&!["GET","HEAD"].includes(options.method||"GET")) window.__writes.push(url.pathname);
          let body={data:[],rows:[],items:[],total:0,unread:0};
          if(url.pathname==="/api/jobs/kanban") body=Object.fromEntries(["new","waiting","on_hold","qc","in_progress","waiting_parts","completed","invoiced","paid","delivered","cancelled"].map(key=>[key,[]]));
          else if(url.pathname==="/api/jobs") body=url.searchParams.get("view")==="archive"?{data:[job],total:51}:{data:[],total:0};
          else if(url.pathname==="/api/jobs/"+job.id) body={job,parts:[{id:"part",description:"Original service",qty:"1",...(role!=="technician"?{line_total:"100"}:{})}],invoices:role==="technician"?[]:[{id:"invoice",ref:"INV-HISTORY-BROWSER",total:"105",paid_amount:"5",status:"sent"}],reportNotes:[{id:"note",note:"Original approved report.",created_at:job.created_at}],techNotes:[],timeLogs:[],statusHistory:[{id:"history",from_status:"on_hold",to_status:"in_progress",created_at:job.created_at}]};
          else if(url.pathname==="/api/invoices/invoice") body={invoice:{ref:"INV-HISTORY-BROWSER",subtotal:"100",tax_amount:"5",total:"105"},lineItems:[{id:"line",description:"Saved invoice line",qty:"1",line_total:"100"}],payments:[{id:"payment",amount:"5",method:"cash",paid_at:job.created_at}]};
          else if(url.pathname==="/api/job-reports/job/"+job.id) body={report:{id:"report",version:1,status:"approved",body:{tasks:[{id:"task",description:"Original task",status:"completed"}],parts:[],inspections:[],findings:[],photos:[],comments:"Original structured report."}}};
          return new Response(JSON.stringify(body),{headers:{"Content-Type":"application/json"}});
        };
      })()` });
      await page("Page.navigate", { url: "http://localhost:80/express-jobs?tenant=demo-workshop" });
      await until("Array.from(document.querySelectorAll('aside a')).some(a=>a.textContent.trim()==='Express Jobs')");
      assert.equal(await evaluate("Array.from(document.querySelectorAll('aside a')).some(a=>a.textContent.trim()==='Express')"), false);
      if (role === "owner") {
        await until("document.querySelector('[data-board-lane=\"invoiced\"]')");
        assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('[data-board-lane]')).map(node=>node.dataset.boardLane)"), ["waiting", "on_hold", "completed", "invoiced"]);
        await evaluate("Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Previous Express history').click()");
      } else {
        await until("document.body.innerText.includes('Assigned to me')");
        await evaluate("Array.from(document.querySelectorAll('a')).find(link=>link.textContent==='Previous Express history').click()");
      }
      await until("location.pathname==='/express-jobs/history' && document.body.innerText.includes('QR-HISTORY-BROWSER')");
      assert.ok(await evaluate("location.search.includes('tenant=demo-workshop')"));
      await evaluate("Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Next').click()");
      await until("window.__reads.some(url=>url.includes('view=archive')&&url.includes('page=2'))");
      await evaluate("Array.from(document.querySelectorAll('a')).find(a=>a.textContent==='QR-HISTORY-BROWSER').click()");
      await until("document.body.innerText.includes('Original approved report.') && document.body.innerText.includes('Original structured report.')");
      assert.equal(await evaluate("Array.from(document.querySelectorAll('button')).some(button=>/^(Edit|Delete|Move|Submit|Approve|New Express|Complete Job)/.test(button.textContent.trim()))"), false);
      assert.ok(await evaluate("document.body.innerText.includes('Read-only history.') && document.body.innerText.includes('Work Started')"));
      if (role === "owner") {
        await evaluate("Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='View saved invoice').click()");
        await until("document.body.innerText.includes('Saved invoice line') && document.body.innerText.includes('Payment: 5.00')");
      } else {
        assert.equal(await evaluate("document.body.innerText.includes('Saved invoices') || document.body.innerText.includes('Total:')"), false);
      }
      await page("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await page("Page.navigate", { url: "http://localhost:80/quick-repairs?tenant=demo-workshop" });
      await until("location.pathname==='/express-jobs/history' && document.body.innerText.includes('QR-HISTORY-BROWSER')");
      await page("Page.navigate", { url: `http://localhost:80/quick-repairs/${jobId}?tenant=demo-workshop` });
      await until(`location.pathname==='/express-jobs/history/${jobId}' && document.body.innerText.includes('Original structured report.')`);
      assert.deepEqual(await evaluate("window.__writes"), []);
      await send("Target.closeTarget", { targetId });
    }
    assert.deepEqual(errors, []);
  } finally {
    socket?.close(); const stopped = once(browser, "exit"); browser.kill(); await stopped;
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
