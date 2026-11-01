import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";

// Explicit opt-in; hardcoded localhost + isolated public preview fixture login.
// Never accepts a production URL, and removes only the job this test creates.
const drawnSignature = process.env.CHECK_IN_SIGNATURE_MODE === "drawn";
test(`real service-job check-in persists with ${drawnSignature ? "drawn" : "typed"} signature and cannot change fetched identity`, {
  skip: process.env.RUN_CHECK_IN_E2E !== "1", timeout: process.env.RUN_STAGE_POLICY_E2E === "1" ? 300_000 : process.env.RUN_QUOTE_REVISION_E2E === "1" || process.env.RUN_MILEAGE_E2E === "1" ? 240_000 : 90_000,
}, async () => {
  const origin = "http://localhost:80";
  const login = await fetch(`${origin}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "owner@preview.invalid", password: "PreviewOnly!2026", tenantSlug: "demo-workshop" }),
  });
  assert.equal(login.status, 200, "Isolated development fixture must exist");
  const auth = await login.json();
  const headers = { "Content-Type": "application/json", "x-session-token": auth.sessionToken };
  const api = async (path, method = "GET", body) => {
    const response = await fetch(`${origin}/api/${path}${path.includes("?") ? "&" : "?"}tenant=demo-workshop`, {
      method, headers, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, data: await response.json() };
  };
  const clients = await api("clients"), vehicles = await api("vehicles"), bookings = await api("bookings");
  assert.equal(clients.status, 200); assert.equal(vehicles.status, 200);
  let mileageVehicleId;
  if (process.env.RUN_MILEAGE_E2E === "1") {
    const vehicle = await api("vehicles", "POST", {
      client_id: clients.data.data[0].id, plate: `MILEAGE-${Date.now().toString().slice(-7)}`,
      make: "Toyota", model: "Corolla", mileage: "34000", vin: "FICTIONALMILEAGETEST",
    });
    assert.equal(vehicle.status, 201);
    mileageVehicleId = vehicle.data.id;
    assert.ok(mileageVehicleId);
  }
  const created = await api("jobs", "POST", {
    type: "service_job", client_id: clients.data.data[0].id, vehicle_id: mileageVehicleId ?? vehicles.data.data[0].id,
    booking_id: bookings.data.rows?.[0]?.id, internal_note: "Fictional check-in regression fixture",
  });
  assert.equal(created.status, 201);
  const jobId = created.data.job.id;
  const profile = await mkdtemp("/tmp/ceeda-check-in-test-");
  let browser, socket, deliveryInvoiceId, revisionQuoteId, comebackId;
  try {
    if (process.env.RUN_MILEAGE_E2E === "1") {
      assert.equal((await api(`jobs/${jobId}`, "PUT", { mileage_in: "34000" })).status, 200);
      const before = (await api(`jobs/${jobId}`)).data;
      for (const reading of ["-1", "1.5", "NaN", "", "100000000"]) {
        assert.equal((await api(`jobs/${jobId}`, "PUT", { mileage_in: reading })).status, 400);
      }
      const blocked = await api(`jobs/${jobId}`, "PUT", { mileage_in: "100", bay: "MUST-NOT-SAVE" });
      assert.equal(blocked.status, 409);
      assert.equal(blocked.data.code, "mileage_override_required");
      let detail = (await api(`jobs/${jobId}`)).data;
      assert.equal(detail.job.mileage_in, "34000");
      assert.equal(detail.job.vehicle_mileage, "34000");
      assert.equal(detail.job.bay, null);
      assert.equal(detail.statusHistory.length, before.statusHistory.length);
      assert.equal((await api(`jobs/${jobId}`, "PUT", { mileage_in: "100", mileage_override: true })).status, 409);
      const override = await api(`jobs/${jobId}`, "PUT", {
        mileage_in: "100", mileage_override: true, mileage_override_reason: "Fictional original reading was a typo",
        expected_mileage_in: "34000", expected_vehicle_mileage: "34000", changed_by: "11111111-1111-4111-8111-111111111111",
      });
      assert.equal(override.status, 200, JSON.stringify(override.data));
      detail = (await api(`jobs/${jobId}`)).data;
      assert.equal(detail.job.mileage_in, "100");
      assert.equal(detail.job.vehicle_mileage, "34000", "An override must never lower vehicle mileage");
      assert.ok(detail.statusHistory.at(-1).note.includes("34,000 km → 100 km"));
      assert.ok(detail.statusHistory.at(-1).note.includes("Fictional original reading was a typo"));
      assert.equal(detail.statusHistory.at(-1).changed_by_name, auth.user.name);
      assert.equal((await api(`jobs/${jobId}`, "PUT", {
        mileage_in: "50", mileage_override: true, mileage_override_reason: "Fictional stale form",
        expected_mileage_in: "34000", expected_vehicle_mileage: "34000",
      })).data.code, "mileage_changed");
      const unchanged = await api(`jobs/${jobId}`, "PUT", { mileage_in: "100" });
      assert.equal(unchanged.status, 200);
      assert.equal(unchanged.data.mileageHistory.length, 0);
    }
    assert.equal((await api(`jobs/${jobId}/status`, "POST", { status: "waiting" })).status, 409, "Cannot bypass check-in form");
    const options = await api(`jobs/${jobId}/check-in`);
    assert.equal(options.status, 200);
    const invalid = await api(`jobs/${jobId}/check-in`, "POST", { mileage: -1 });
    assert.equal(invalid.status, 400);
    assert.equal((await api(`jobs/${jobId}`)).data.job.status, "new");
    browser = spawn("/repl/tools/bin/chromium", ["--headless", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
    const endpoint = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Chromium startup timeout")), 10_000);
      browser.once("error", reject);
      browser.stderr.on("data", chunk => {
        const match = String(chunk).match(/DevTools listening on (ws:\/\/\S+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    socket = new WebSocket(endpoint); await once(socket, "open");
    let sequence = 0;
    const pending = new Map(), exceptions = [];
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const request = pending.get(message.id); pending.delete(message.id);
        message.error ? request.reject(new Error(message.error.message)) : request.resolve(message.result);
      } else if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.text);
    };
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++sequence; pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const page = (method, params) => send(method, params, sessionId);
    const evaluate = async expression => {
      const response = await page("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      assert.ok(!response.exceptionDetails, response.exceptionDetails?.text);
      return response.result.value;
    };
    const until = async expression => {
      const deadline = Date.now() + 12_000;
      while (Date.now() < deadline) { if (await evaluate(expression)) return; await new Promise(r => setTimeout(r, 100)); }
      assert.fail(`Browser condition did not become true: ${expression}`);
    };
    await page("Runtime.enable"); await page("Page.enable");
    const session = { ...auth.user, sessionToken: auth.sessionToken, tenantSlug: auth.tenant.slug, tenantName: auth.tenant.name };
    await page("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem('ceeda_session', ${JSON.stringify(JSON.stringify(session))});localStorage.setItem('ceeda_tenant_slug','demo-workshop');` });
    await page("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
    await page("Page.navigate", { url: `${origin}/jobs/${jobId}` });
    await until(`!![...document.querySelectorAll('button')].find(e=>e.textContent.includes('Start Check-in'))`);
    await evaluate(`[...document.querySelectorAll('button')].find(e=>e.textContent.includes('Start Check-in')).click()`);
    await until(`!!document.querySelector('input[aria-label="Mileage at check-in (km)"]')`);
    assert.deepEqual(await evaluate(`([...document.querySelectorAll('.checkin-production section')].slice(0,2)).map(s=>[...s.querySelectorAll('input,select,textarea')].map(e=>e.getAttribute('aria-label')))`), [[], ["Mileage at check-in (km)", "Fuel level (%)"]]);
    assert.equal(await evaluate(`document.querySelector('[aria-label="Service requirements"]').value`), "");
    assert.equal(await evaluate(`document.querySelector('[aria-label="Mileage at check-in (km)"]').value`), "");
    assert.equal(await evaluate(`!!document.querySelector('[aria-label="Assigned Service Advisor"]')`), false);
    assert.ok(await evaluate(`parseFloat(getComputedStyle(document.querySelector('.checkin-label')).fontSize)>=13`), "Field labels use larger text");
    assert.ok(await evaluate(`parseFloat(getComputedStyle(document.querySelector('[aria-label="Mileage at check-in (km)"]')).fontSize)>=14`), "Entered values use larger text");
    const checkScrolling = async (width, height) => {
      await page("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await until(`(()=>{const r=document.querySelector('[role=dialog]').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth})()`);
      await evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
      await evaluate(`document.querySelector('.checkin-dialog-body').scrollTop=0`);
      const geometry = await evaluate(`(()=>{const e=document.querySelector('.checkin-dialog-body'),r=e.getBoundingClientRect();return {overflow:e.scrollHeight>e.clientHeight,x:r.left+8,y:r.top+Math.min(100,r.height/2)}})()`);
      assert.ok(geometry.overflow, "Long form must have its own bounded scrolling area");
      await page("Input.dispatchMouseEvent", { type: "mouseMoved", x: geometry.x, y: geometry.y });
      await page("Input.dispatchMouseEvent", { type: "mouseWheel", x: geometry.x, y: geometry.y, deltaX: 0, deltaY: 4000 });
      try {
        await until(`document.querySelector('.checkin-dialog-body').scrollTop>0`);
      } catch (error) {
        console.log("Scroll geometry", geometry, await evaluate(`(()=>{const e=document.querySelector('.checkin-dialog-body'),r=e.getBoundingClientRect(),p=document.elementFromPoint(${geometry.x},${geometry.y});return {width:innerWidth,height:innerHeight,body:{top:r.top,left:r.left,height:r.height,width:r.width,scroll:e.scrollHeight,client:e.clientHeight},hit:p?.tagName,hitClass:p?.className,overflow:getComputedStyle(e).overflowY,formHeight:e.parentElement.getBoundingClientRect().height}})()`));
        throw error;
      }
      await until(`(()=>{const e=document.querySelector('.checkin-dialog-body');return e.scrollTop+e.clientHeight>=e.scrollHeight-2})()`);
      assert.ok(await evaluate(`(()=>{const b=document.querySelector('button[type=submit]').getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight})()`), "Complete Check-In stays visible");
      await evaluate(`(document.querySelector('[aria-label="Typed customer signature"]')||document.querySelector('[aria-label="Draw customer signature"]')).scrollIntoView({block:'nearest'})`);
      const signature = await evaluate(`(()=>{const r=document.querySelector('[aria-label="Typed customer signature"]')||document.querySelector('[aria-label="Draw customer signature"]');const b=r.getBoundingClientRect(),p=document.querySelector('.checkin-dialog-body').getBoundingClientRect();return {top:b.top,bottom:b.bottom,bodyTop:p.top,bodyBottom:p.bottom}})()`);
      assert.ok(signature.top >= signature.bodyTop - 1 && signature.bottom <= signature.bodyBottom + 1, `Signature is reachable: ${JSON.stringify(signature)}`);
      await evaluate(`document.querySelector('.checkin-dialog-body').scrollTop=0`);
    };
    await checkScrolling(1280, 720);
    await checkScrolling(390, 844);
    await checkScrolling(844, 390);
    await page("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
    const desktop = await page("Page.captureScreenshot", { format: "png" });
    await writeFile("/tmp/ceeda-check-in-desktop.png", Buffer.from(desktop.data, "base64"));
    await page("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await until(`(()=>{const r=document.querySelector('[role=dialog]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()`);
    assert.ok(await evaluate(`document.querySelector('[role=dialog]').scrollWidth<=document.querySelector('[role=dialog]').clientWidth+1`));
    const mobile = await page("Page.captureScreenshot", { format: "png" });
    await writeFile("/tmp/ceeda-check-in-mobile.png", Buffer.from(mobile.data, "base64"));
    await page("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
    // Place a damage mark and attach a real tiny PNG through the browser file input.
    await evaluate(`(()=>{const svg=document.querySelector('.checkin-production svg[aria-label^="Vehicle condition views"]');const r=svg.getBoundingClientRect();svg.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:r.left+r.width*.3,clientY:r.top+r.height*.3}));})()`);
    const imagePath = `${profile}/fictional-condition.png`;
    await writeFile(imagePath, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9N0AAAAASUVORK5CYII=", "base64"));
    const dom = await page("DOM.getDocument", {});
    const fileInput = await page("DOM.querySelector", { nodeId: dom.root.nodeId, selector: ".checkin-production input[type=file]" });
    assert.ok(fileInput.nodeId);
    await page("DOM.setFileInputFiles", { nodeId: fileInput.nodeId, files: [imagePath] });
    await evaluate(`(()=>{
      const set=(selector,value)=>{const e=document.querySelector(selector);const proto=e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));};
      set('[aria-label="Mileage at check-in (km)"]','65432');
      set('[aria-label="Fuel level (%)"]','0');
      set('[aria-label="Service requirements"]','Fictional check-in regression: steering noise');
      document.querySelector('[aria-label="Valuables confirmation"]').click();
      document.querySelector('[aria-label="Accept terms and conditions"]').click();
      ${drawnSignature ? "" : "[...document.querySelectorAll('button')].find(e=>e.textContent==='Type Name').click();"}
    })()`);
    if (drawnSignature) {
      const position = await evaluate(`(()=>{const e=document.querySelector('[aria-label="Draw customer signature"]');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.left+25,y:r.top+35}})()`);
      await page("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...position });
      await page("Input.dispatchMouseEvent", { type: "mouseMoved", buttons: 1, x: position.x + 45, y: position.y - 15 });
      await page("Input.dispatchMouseEvent", { type: "mouseMoved", buttons: 1, x: position.x + 95, y: position.y + 15 });
      await page("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, x: position.x + 95, y: position.y + 15 });
    } else {
      await until(`!!document.querySelector('[aria-label="Typed customer signature"]')`);
      await evaluate(`(()=>{const e=document.querySelector('[aria-label="Typed customer signature"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Fictional Customer');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    }
    await until(`![...document.querySelectorAll('button')].find(e=>e.textContent.includes('Complete Check-In')).disabled`);
    const saveStarted = Date.now();
    await evaluate(`[...document.querySelectorAll('button')].find(e=>e.textContent.includes('Complete Check-In')).click()`);
    await until(`document.querySelector('[role=dialog]')?.innerText.includes('Assign bay and technician')`);
    console.log(`Check-in click to assignment popup (${drawnSignature ? "drawn signature + photo" : "typed signature + photo"}): ${Date.now() - saveStarted}ms`);
    await until(`!!document.querySelector('[aria-label="Assigned technician"]')`);
    assert.equal(await evaluate(`document.querySelector('[role=dialog] form').checkValidity()`), false, "Bay and technician are required to save the assignment");
    await until(`document.body.innerText.includes('Vehicle check-in record')`);
    const saved = await api(`jobs/${jobId}`);
    assert.equal(saved.data.job.status, "waiting");
    assert.equal(saved.data.job.mileage_in, "65432");
    assert.equal(saved.data.checkIn.levelPercent, 0);
    if (drawnSignature) {
      assert.equal(saved.data.checkIn.signature.mode, "drawn");
      assert.match(saved.data.checkIn.signature.image, /^\/objects\/uploads\//);
    } else assert.equal(saved.data.checkIn.signature.name, "Fictional Customer");
    assert.equal(saved.data.checkIn.damage.length, 1);
    const photoPath = saved.data.checkIn.damage[0].photo;
    assert.match(photoPath, /^\/objects\/uploads\//);
    const mediaUrl = `${origin}/api/jobs/${jobId}/check-in/media?tenant=demo-workshop&path=${encodeURIComponent(photoPath)}`;
    assert.equal((await fetch(mediaUrl)).status, 401, "Condition photos are private");
    const media = await fetch(mediaUrl, { headers });
    assert.equal(media.status, 200);
    assert.equal(media.headers.get("content-type"), "image/png");
    assert.ok((await media.arrayBuffer()).byteLength > 0);
    assert.equal(saved.data.techNotes.some(n => n.type === "check_in"), false);
    assert.equal(saved.data.job.bay, null);
    assert.equal(saved.data.job.technician_id, null);
    const team = await api("jobs/meta/technicians");
    const technicianId = team.data.data.find(person => person.role === "technician").id;
    await evaluate(`(()=>{
      const bay=document.querySelector('[aria-label="Bay number"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(bay,'TEST-BAY-2');
      bay.dispatchEvent(new Event('input',{bubbles:true}));
      const tech=document.querySelector('[aria-label="Assigned technician"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(tech,${JSON.stringify(technicianId)});
      tech.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await evaluate(`[...document.querySelectorAll('button')].find(e=>e.textContent==='Save assignment').click()`);
    await until(`!document.querySelector('[role=dialog]')`);
    const assigned = await api(`jobs/${jobId}`);
    assert.equal(assigned.data.job.bay, "TEST-BAY-2");
    assert.equal(assigned.data.job.technician_id, technicianId);
    assert.equal(assigned.data.job.status, "waiting", "Assignment must not advance the inspection stage");
    assert.deepEqual(assigned.data.checkIn, saved.data.checkIn, "Assignment must preserve the signed check-in");
    await reload();
    await until(`document.body.innerText.includes('Vehicle check-in record')`);
    await until(`document.body.innerText.includes('65,432')`);
    assert.equal((await api(`jobs/${jobId}`)).data.job.bay, "TEST-BAY-2");
    const input = { ...saved.data.checkIn, damage: [] };
    // Saved drawn signatures contain private paths, not reusable upload tickets.
    // Use a valid typed-signature request to exercise the duplicate-save guard.
    input.signature = { mode: "typed", name: "Fictional duplicate attempt" };
    for (const key of ["version", "recordedAt", "recordedBy", "bookingId", "customer", "vehicle", "levelKind", "termsText"]) delete input[key];
    assert.equal((await api(`jobs/${jobId}/check-in`, "POST", input)).status, 409);
    if (process.env.RUN_MILEAGE_E2E === "1") {
      await until(`!!document.querySelector('[aria-label="Edit vehicle and job details"]')`);
      await evaluate(`document.querySelector('[aria-label="Edit vehicle and job details"]').click()`);
      await until(`!!document.querySelector('#edit-mileage')`);
      await evaluate(`(()=>{const field=document.querySelector('#edit-mileage');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'100');field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await until(`!!document.querySelector('#edit-mileage-override')`);
      await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent==='Save').click()`);
      await until(`document.body.innerText.includes('Confirm the mileage override and enter a reason')`);
      assert.equal((await api(`jobs/${jobId}`)).data.job.mileage_in, "65432");
      await evaluate(`document.querySelector('#edit-mileage-override').click()`);
      await until(`!!document.querySelector('#edit-mileage-override-reason')`);
      await evaluate(`(()=>{const field=document.querySelector('#edit-mileage-override-reason');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Fictional audited correction in browser');field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent==='Save').click()`);
      await until(`!document.querySelector('#edit-mileage')`);
      assert.equal(await evaluate(`document.querySelector('[data-testid="job-mileage-reading"]').textContent.trim()`), "100 km", "Saved reading appears immediately without reloading");
      assert.equal(await evaluate(`document.body.innerText.includes('65,432 km → 100 km')`), true);
      let detail = (await api(`jobs/${jobId}`)).data;
      assert.equal(detail.job.vehicle_mileage, "65432");
      assert.equal(detail.statusHistory.at(-1).changed_by_name, auth.user.name);
      await evaluate(`document.querySelector('[aria-label="Edit vehicle and job details"]').click()`);
      await until(`!!document.querySelector('#edit-mileage')`);
      assert.equal(await evaluate(`document.querySelector('#edit-mileage').value`), "100");
      assert.equal(await evaluate(`document.querySelector('#edit-mileage-override').checked`), false);
      await evaluate(`(()=>{const field=document.querySelector('#edit-mileage');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'70000');field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent==='Save').click()`);
      await until(`!document.querySelector('#edit-mileage')`);
      assert.equal(await evaluate(`document.querySelector('[data-testid="job-mileage-reading"]').textContent.trim()`), "70,000 km");
      detail = (await api(`jobs/${jobId}`)).data;
      assert.equal(detail.job.vehicle_mileage, "70000");
      assert.equal(detail.checkIn.mileage, 65432, "Signed intake must remain unchanged by later edits");
      await reload();
      await until(`document.body.innerText.includes('70,000 km')`);
      assert.equal(await evaluate(`document.body.innerText.includes('Fictional audited correction in browser')`), true);
      console.log("Mileage cannot decrease without a reasoned override; vehicle mileage never decreases; named changes render immediately and survive reload.");
    }
    if (process.env.RUN_QUOTE_REVISION_E2E === "1") {
      const add = async (description, unit_price) => {
        const response = await api(`jobs/${jobId}/parts`, "POST", { description, qty: "1", unit_price });
        assert.equal(response.status, 201);
        return response.data.part;
      };
      const first = await add("Fictional approved service", "10");
      await add("Fictional second service", "20");
      const quote = await api(`quotations/from-job/${jobId}`, "POST", {});
      assert.equal(quote.status, 201);
      revisionQuoteId = quote.data.quotation.id;
      const approve = async () => assert.equal((await api(`quotations/${revisionQuoteId}/approve`, "POST", {})).status, 200);
      const getDraft = async () => {
        const detail = (await api(`jobs/${jobId}`)).data;
        assert.equal(detail.quotation.status, "draft");
        assert.equal(detail.quotation.approved_at, null);
        const blocked = await api(`jobs/${jobId}/status`, "POST", { status: "in_progress" });
        assert.equal(blocked.status, 409, JSON.stringify(blocked.data));
        return detail;
      };
      await approve();
      assert.equal((await api(`jobs/${jobId}/status`, "POST", { status: "in_progress" })).status, 200);
      assert.equal((await api(`jobs/${jobId}/status`, "POST", { status: "on_hold", confirmed: true, expected_status: "in_progress", note: "Fictional inspection revision" })).status, 200);
      const added = await add("Fictional added zero-price item", "0");
      let revised = await getDraft();
      assert.equal(revised.parts.length, 3);
      assert.equal(revised.quoteLineItems.length, 3);
      assert.ok(revised.quotationChanges.some(change => change.includes("Fictional added zero-price item") && change.includes("zero-priced")));
      await reload();
      await until(`document.body.innerText.includes('Quotation changed — customer re-approval required')`);
      assert.equal(await evaluate(`document.body.innerText.includes('Fictional added zero-price item')`), true);
      await approve();
      assert.equal((await api(`jobs/${jobId}/status`, "POST", { status: "in_progress" })).status, 200, "New explicit approval allows work");
      assert.equal((await api(`jobs/${jobId}/status`, "POST", { status: "on_hold", confirmed: true, expected_status: "in_progress", note: "Fictional inspection revision" })).status, 200);
      for (const patch of [{ qty: "2" }, { unit_price: "25" }, { description: "Fictional revised item", unit_price: "26" }]) {
        assert.equal((await api(`jobs/${jobId}/parts/${added.id}`, "PATCH", patch)).status, 200);
        revised = await getDraft();
        assert.ok(revised.quotationChanges.some(change => change.includes("Changed")));
        await approve();
      }
      assert.equal((await api(`jobs/${jobId}/parts/${added.id}`, "DELETE")).status, 200);
      revised = await getDraft();
      assert.equal(revised.parts.length, 2);
      assert.equal(revised.quoteLineItems.length, 2);
      assert.ok(revised.quotationChanges.some(change => change.includes("Removed")));
      await approve();
      // An unchanged form save preserves approval.
      assert.equal((await api(`jobs/${jobId}/parts/${first.id}`, "PATCH", { qty: "1" })).status, 200);
      assert.equal((await api(`jobs/${jobId}`)).data.quotation.status, "approved");
      const line = await api(`quotations/${revisionQuoteId}/lines`, "POST", { description: "Fictional quotation-only addition", qty: "1", unit_price: "5" });
      assert.equal(line.status, 201);
      revised = await getDraft();
      assert.equal(revised.parts.length, 3, "Quotation edits also synchronize the job scope");
      await approve();
      assert.equal((await api(`quotations/${revisionQuoteId}/lines/${line.data.line.id}`, "PUT", { qty: "3", unit_price: "6" })).status, 200);
      revised = await getDraft();
      assert.equal(revised.parts.find(part => part.description === "Fictional quotation-only addition").qty, "3.00");
      await approve();
      assert.equal((await api(`quotations/${revisionQuoteId}/lines/${line.data.line.id}`, "DELETE")).status, 200);
      revised = await getDraft();
      assert.equal(revised.parts.length, 2);
      await approve();
      console.log("Quotation approval is reset after add/edit/delete in both job and quotation editors; new approval permits work.");
    }
    // Reproduce Work Done -> tracker Delivered with no invoice.
    assert.equal((await api(`jobs/${jobId}/status`, "POST", { status: "completed", note: "Fictional regression work completed" })).status, 200);
    if (process.env.RUN_STAGE_POLICY_E2E === "1") {
      const before = (await api(`jobs/${jobId}`)).data;
      const noReason = await api(`jobs/${jobId}/status`, "POST", { status: "on_hold" });
      assert.equal(noReason.status, 409);
      assert.equal(noReason.data.code, "backward_confirmation_required");
      assert.equal((await api(`jobs/${jobId}/status`, "POST", {
        status: "on_hold", confirmed: true, note: "Fictional stale review", expected_status: "in_progress",
      })).data.code, "stage_changed");
      assert.equal((await api(`jobs/${jobId}`)).data.statusHistory.length, before.statusHistory.length);
      await reload();
      await until(`!!document.querySelector('[aria-label="Go to Inspection"]')`);
      await evaluate(`document.querySelector('[aria-label="Go to Inspection"]').click()`);
      await until(`!!document.querySelector('#backward-reason')`);
      assert.equal(await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent==='Confirm backward move').disabled`), true);
      await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent==='Cancel').click()`);
      assert.equal((await api(`jobs/${jobId}`)).data.job.status, "completed", "Cancel makes no stage change");
      await evaluate(`document.querySelector('[aria-label="Go to Inspection"]').click()`);
      await until(`!!document.querySelector('#backward-reason')`);
      await evaluate(`(()=>{const field=document.querySelector('#backward-reason');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Fictional return to inspect the leak');field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent==='Confirm backward move').click()`);
      await until(`!document.querySelector('#backward-reason')`);
      const moved = (await api(`jobs/${jobId}`)).data;
      assert.equal(moved.job.status, "on_hold");
      assert.equal(moved.statusHistory.at(-1).changed_by_name, auth.user.name);
      assert.equal(moved.statusHistory.at(-1).note, "Fictional return to inspect the leak");
      assert.equal(await evaluate(`document.body.innerText.includes('Fictional return to inspect the leak')`), true);
      assert.equal((await api(`jobs/${jobId}/status`, "POST", { status: "completed" })).status, 200);
    }
    await reload();
    await until(`!!document.querySelector('[aria-label="Go to Delivered"]')`);
    await evaluate(`document.querySelector('[aria-label="Go to Delivered"]').click()`);
    await until(`document.body.innerText.includes('Create and fully pay an invoice')`);
    let blocked = await api(`jobs/${jobId}/status`, "POST", { status: "delivered" });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.code, "invoice_required");
    let unchanged = await api(`jobs/${jobId}`);
    assert.equal(unchanged.data.job.status, "completed");
    assert.equal(unchanged.data.invoices.length, 0);
    assert.equal(unchanged.data.statusHistory.some(row => row.to_status === "delivered"), false);
    assert.equal(await evaluate(`[...document.querySelectorAll('h2 span')].some(e=>e.textContent.trim()==='Paid')`), false);
    // A draft invoice is not payment, even if its initial total is zero.
    const draft = await api("invoices", "POST", {
      job_id: jobId, client_id: clients.data.data[0].id, tax_rate: "0", notes: "Fictional delivery-gate regression invoice",
    });
    assert.equal(draft.status, 201);
    deliveryInvoiceId = draft.data.invoice.id;
    if (revisionQuoteId) {
      const current = (await api(`jobs/${jobId}`)).data;
      for (const part of current.parts) {
        const line = await api(`invoices/${deliveryInvoiceId}/lines`, "POST", {
          description: part.description, qty: part.qty, unit_price: part.unit_price, type: "part", discount: "0",
        });
        assert.equal(line.status, 201);
      }
    }
    blocked = await api(`jobs/${jobId}/status`, "POST", { status: "delivered" });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.code, "invoice_unpaid");
    await reload();
    await until(`!!document.querySelector('[aria-label="Go to Delivered"]')`);
    await evaluate(`document.querySelector('[aria-label="Go to Delivered"]').click()`);
    await until(`document.body.innerText.includes('The invoice must be paid before delivering')`);
    unchanged = await api(`jobs/${jobId}`);
    assert.equal(unchanged.data.job.status, "completed");
    assert.equal(unchanged.data.statusHistory.some(row => row.to_status === "delivered"), false);
    if (process.env.RUN_STAGE_POLICY_E2E === "1") {
      const technicianLogin = await fetch(`${origin}/api/auth/login`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "technician@preview.invalid", password: "PreviewOnly!2026", tenantSlug: "demo-workshop" }),
      });
      assert.equal(technicianLogin.status, 200);
      const technicianAuth = await technicianLogin.json();
      const tech = async (path, body) => {
        const response = await fetch(`${origin}/api/${path}?tenant=demo-workshop`, {
          method: "POST", headers: { ...headers, "x-session-token": technicianAuth.sessionToken }, body: JSON.stringify(body),
        });
        return { status: response.status, data: await response.json() };
      };
      const before = (await api(`jobs/${jobId}`)).data;
      assert.equal((await tech(`jobs/${jobId}/status`, {
        status: "on_hold", confirmed: true, expected_status: "completed", note: "Fictional unauthorized correction",
      })).status, 403);
      assert.equal((await api(`jobs/${jobId}`)).data.statusHistory.length, before.statusHistory.length);
      const ownerCorrection = await api(`jobs/${jobId}/status`, "POST", {
        status: "on_hold", confirmed: true, expected_status: "completed", note: "Fictional manager correction after invoicing",
        changed_by: technicianAuth.user.id,
      });
      assert.equal(ownerCorrection.status, 200, JSON.stringify(ownerCorrection.data));
      const audit = (await api(`jobs/${jobId}`)).data.statusHistory.at(-1);
      assert.equal(audit.changed_by_name, auth.user.name, "Ignore caller-supplied staff identity");
      assert.equal((await api(`jobs/${jobId}/status`, "POST", { status: "completed" })).status, 200);
      const invoice = (await api(`invoices/${deliveryInvoiceId}`)).data.invoice;
      const due = Number(invoice.total) - Number(invoice.paid_amount ?? 0) - Number(invoice.advance_from_quotation ?? 0);
      assert.ok(due > 0, "Fictional invoice must have a real balance to test paid delivery");
      const payment = await api(`invoices/${deliveryInvoiceId}/payments`, "POST", { amount: String(due), method: "cash", note: "Fictional comeback regression payment" });
      assert.equal(payment.status, 201, JSON.stringify(payment.data));
      assert.equal((await api(`jobs/${jobId}/status`, "POST", { status: "delivered" })).status, 200);
      const closed = (await api(`jobs/${jobId}`)).data;
      assert.equal(closed.invoices[0].status, "paid");
      const immutableInvoice = (await api(`invoices/${deliveryInvoiceId}`)).data.invoice;
      assert.equal((await api(`jobs/${jobId}/status`, "POST", {
        status: "on_hold", confirmed: true, expected_status: "delivered", note: "Fictional forbidden rewind",
      })).data.code, "comeback_required");
      assert.equal((await api(`jobs/${jobId}/status`, "POST", { status: "cancelled" })).data.code, "comeback_required");
      assert.equal((await api(`jobs/${jobId}`)).data.statusHistory.length, closed.statusHistory.length);
      assert.equal((await tech(`jobs/${jobId}/comeback`, { confirmed: true, reason: "Fictional unauthorized comeback" })).status, 403);
      assert.equal((await api(`jobs/${jobId}/comeback`, "POST", { confirmed: true, reason: "   " })).status, 400);
      await reload();
      await until(`!!document.querySelector('[aria-label="Go to Inspection"]')`);
      await evaluate(`document.querySelector('[aria-label="Go to Inspection"]').click()`);
      await until(`!!document.querySelector('#comeback-reason')`);
      assert.equal(await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent==='Create comeback job').disabled`), true);
      await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent==='Cancel').click()`);
      await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Reopen as comeback').click()`);
      await until(`!!document.querySelector('#comeback-reason')`);
      await evaluate(`(()=>{const field=document.querySelector('#comeback-reason');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Fictional leak returned after collection');field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await evaluate(`[...document.querySelectorAll('[role=dialog] button')].find(b=>b.textContent==='Create comeback job').click()`);
      await until(`location.pathname !== '/jobs/${jobId}' && !document.querySelector('#comeback-reason')`);
      comebackId = await evaluate(`location.pathname.split('/').at(-1)`);
      await until(`document.body.innerText.includes('Comeback for')`);
      const child = (await api(`jobs/${comebackId}`)).data;
      assert.equal(child.job.status, "new");
      assert.equal(child.job.client_id, closed.job.client_id);
      assert.equal(child.job.vehicle_id, closed.job.vehicle_id);
      assert.equal(child.quotation, null);
      assert.equal(child.invoices.length, 0);
      assert.equal(child.checkIn, null);
      assert.equal(child.parts.length, 0);
      assert.equal(child.comebackLinks[0].jobId, jobId);
      const original = (await api(`jobs/${jobId}`)).data;
      assert.equal(original.job.status, "delivered");
      assert.equal(original.comebackLinks[0].jobId, comebackId);
      assert.deepEqual((await api(`invoices/${deliveryInvoiceId}`)).data.invoice, immutableInvoice, "Comeback must not change the original paid invoice");
      assert.equal((await api(`jobs/${jobId}/comeback`, "POST", { reason: "Fictional double click", confirmed: true })).data.code, "comeback_exists");
      await reload();
      await until(`document.body.innerText.includes('Comeback for')`);
      console.log("Backward clicks require confirmation and a named reason; invoiced roles are enforced; delivered jobs create a separate linked comeback without changing billing.");
    }
    async function reload() {
      await evaluate(`window.__ceedaTestReload = true`);
      await page("Page.reload", { ignoreCache: true });
      await until(`window.__ceedaTestReload !== true && document.readyState === 'complete'`);
    }
    assert.equal(exceptions.length, 0, exceptions.join("\n"));
  } finally {
    socket?.close();
    if (browser) { const stopped = once(browser, "exit"); browser.kill(); await stopped; }
    await rm(profile, { recursive: true, force: true });
    if (comebackId) await api(`jobs/${comebackId}`, "DELETE");
    if (deliveryInvoiceId) await api(`invoices/${deliveryInvoiceId}`, "DELETE");
    if (revisionQuoteId) await api(`quotations/${revisionQuoteId}`, "DELETE");
    await api(`jobs/${jobId}`, "DELETE");
    if (mileageVehicleId) await api(`vehicles/${mileageVehicleId}`, "DELETE");
  }
});
