import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db, usersTable, blogPostsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { issueAdminSessionCookie } from "../../routes/admin";
import { databaseConnectionConfig } from "../../../../../lib/db/src/connectionConfig";
import { normalizeDraft,compile,importDocument } from "./content";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp,rm,writeFile,readFile } from "node:fs/promises";
import sharp from "sharp";
import { objectStorageClient } from "../objectStorage";
if(databaseConnectionConfig().environment!=="development")throw new Error("Development only");
const id=randomUUID(),slug="test-blog-"+id;
let cookie="",postId:string|undefined,browser:any,socket:any,profile="";
let uploadedImage="";
const importedImages: string[] = [];
const origin="http://localhost:80";
const request=async(path:string,method="GET",body?:unknown,auth=true)=>{
  const r=await fetch(origin+"/api/"+path,{method,headers:{"Content-Type":"application/json",...(auth?{Cookie:cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});
  return {status:r.status,data:r.status===204?null:await r.json()};
};
try{
  await db.insert(usersTable).values({id,email:`cms-test-${id}@example.invalid`,name:"Temporary CMS verifier",role:"platform_admin",is_active:true});
  issueAdminSessionCookie({cookie:(name,value)=>{cookie=`${name}=${value}`;}},id);
  assert.equal((await request("admin/blog","GET",undefined,false)).status,401);
  const image=await sharp({create:{width:8,height:8,channels:3,background:"#161aff"}}).png().toBuffer();
  const uploaded=await request("admin/blog/images","POST",{filename:"test.png",base64:image.toString("base64")});
  assert.equal(uploaded.status,200,JSON.stringify(uploaded.data));uploadedImage=uploaded.data.url;
  const downloaded=await fetch(origin+uploadedImage);
  assert.equal(downloaded.status,200);assert.ok(downloaded.headers.get("content-type")?.includes("image/webp"));
  let draft=normalizeDraft({title:"CMS verification",slug,description:"Testing the blog publishing flow.",body:"## Test section\n\nOriginal live text.\n\n## FAQ\n\n### Is this visible?\n\nYes, it is.",heroImage:"/images/blog/hello-world.webp",heroAlt:"Test illustration"});
  assert.equal(compile(draft).faq.length,1);
  assert.ok(!compile({...draft,body:'<script>alert(1)</script><img src=x onerror="alert(1)">'}).html.includes("onerror"));
  for(const [filename,text] of [["post.md","---\ntitle: Import check\n---\n# Import check\n\nBody"],["post.txt","# Import check\n\nBody"],["post.html","<h1>Import check</h1><p>Body</p>"],["post.json",JSON.stringify({...draft,title:"Import check"})]]) {
    assert.equal((await request("admin/blog/import","POST",{filename,base64:Buffer.from(text).toString("base64")})).data.title,"Import check");
  }
  const created=await request("admin/blog","POST",draft);assert.equal(created.status,201);postId=created.data.id;
  assert.equal((await fetch(origin+"/blog/"+slug)).status,404);
  assert.equal((await request("admin/blog/preview","POST",draft)).status,200);
  let published=await request(`admin/blog/${postId}/publish`,"POST",{revision:created.data.revision});assert.equal(published.status,200);
  assert.ok((await (await fetch(origin+"/blog/"+slug)).text()).includes("Original live text."));
  const saved=await request(`admin/blog/${postId}`,"PUT",{revision:published.data.revision,draft:{...draft,body:"Unpublished changed text"}});
  assert.equal(saved.status,200);
  assert.ok((await (await fetch(origin+"/blog/"+slug)).text()).includes("Original live text."));
  assert.equal((await request(`admin/blog/${postId}/publish`,"POST",{revision:published.data.revision})).status,409);
  published=await request(`admin/blog/${postId}/publish`,"POST",{revision:saved.data.revision});
  assert.equal(published.status,200);
  for(const path of ["/blog","/rss.xml","/llms.txt","/sitemap.xml"])assert.ok((await(await fetch(origin+path)).text()).includes(slug),path);
  assert.equal((await request(`admin/blog/${postId}`,"DELETE")).status,409);
  assert.equal((await request(`admin/blog/${postId}/unpublish`,"POST",{revision:published.data.revision})).status,200);
  assert.equal((await fetch(origin+"/blog/"+slug)).status,404);
  assert.equal((await request(`admin/blog/${postId}`,"DELETE")).status,204);
  postId=undefined;
  // Real browser, authentic cookie, transient test identity; no auth bypass in application.
  profile=await mkdtemp("/tmp/blog-browser-");
  browser=spawn("/repl/tools/bin/chromium",["--headless","--no-sandbox","--disable-dev-shm-usage","--remote-debugging-port=0",`--user-data-dir=${profile}`],{stdio:["ignore","ignore","pipe"]});
  const endpoint=await new Promise<string>((resolve,reject)=>{let output="";browser.stderr.on("data",(d:any)=>{output+=d.toString();const match=output.match(/DevTools listening on (ws:\/\/[^\s]+)/);if(match)resolve(match[1]);});browser.on("error",reject);});
  socket=new WebSocket(endpoint);await once(socket,"open");
  let count=0;const pending=new Map();
  socket.onmessage=(e:any)=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(new Error(m.error.message)):p.resolve(m.result);}};
  const send=(method:string,params:any={},sessionId?:string):Promise<any>=>new Promise((resolve,reject)=>{const n=++count;pending.set(n,{resolve,reject});socket.send(JSON.stringify({id:n,method,params,sessionId}));});
  const {targetId}=await send("Target.createTarget",{url:"about:blank"});
  const {sessionId}=await send("Target.attachToTarget",{targetId,flatten:true});
  const page=(method:string,params:any={})=>send(method,params,sessionId);
  await page("Network.enable");
  await page("Network.setCookie",{name:cookie.split("=")[0],value:cookie.slice(cookie.indexOf("=")+1),url:origin,httpOnly:true});
  await page("Page.navigate",{url:origin+"/admin-console/blog"});
  const evaluate=async(expression:string)=>{const result=await page("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description ?? "Browser script failed");return result.result.value;};
  const until=async(expression:string)=>{for(let n=0;n<300;n++){if(await evaluate(`(async()=>Boolean(await (${expression})))()`))return;await new Promise(r=>setTimeout(r,150));}throw new Error("Browser condition failed: "+expression+"; "+await evaluate("document.body.innerText.slice(-2500)"));};
  await until(`document.body?.innerText.includes('New post') && !document.body?.innerText.includes('Loading')`);
  await evaluate(`document.querySelector('[data-testid="button-new-post"]').click()`);
  await until(`document.querySelector('textarea')`);
  assert.ok(await evaluate(`document.body.innerText.includes('Publish')`));
  const editorialFixture = process.env.BLOG_IMPORT_FIXTURE;
  const imported=editorialFixture
    ? (await readFile(editorialFixture,"utf8")).replace("winter-car-maintenance-checklist",slug)
    : `---\ntitle: Browser CMS test\nslug: ${slug}\ndescription: Browser publishing verification\nheroImage: /images/blog/hello-world.webp\nheroAlt: Example illustration\n---\n## Browser verification\n\nCreated through the admin editor.`;
  await evaluate(`(()=>{const transfer=new DataTransfer();transfer.items.add(new File([${JSON.stringify(imported)}],"browser-post.md",{type:"text/markdown"}));const input=Array.from(document.querySelectorAll('input[type=file]')).find(i=>i.accept.includes('.md'));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  await until(`document.querySelector('textarea')?.value?.length > 0`);
  if(editorialFixture){
    await until(`document.querySelector('[data-testid="input-title"]').value === 'Winter Car Maintenance: 5 Checks Every Repair Shop Should Do'`);
    importedImages.push(...await evaluate(`Array.from(new Set((document.querySelector('[data-testid="input-hero-url"]').value + '\\n' + Array.from(document.querySelectorAll('textarea')).map(t=>t.value).join('\\n')).match(/\\/api\\/public\\/blog\\/images\\/[a-f0-9-]+\\.webp/g) || []))`));
    assert.equal(importedImages.length, 6, "All six Pexels photos should be stored");
    assert.ok(await evaluate(`document.querySelector('[data-testid="image-import-warnings"]').innerText.includes('Image 2: local file')`));
    await until(`!document.querySelector('[data-testid="publish-requirements"]')`);
  }
  await evaluate(`document.querySelector('[data-testid="button-preview"]').click()`);
  const expectedText=editorialFixture?"Battery: test it before the cold does":"Browser verification";
  await until(`document.querySelector('iframe')?.contentDocument?.body?.innerText.includes(${JSON.stringify(expectedText)})`);
  if(editorialFixture)assert.ok(await evaluate(`!document.querySelector('iframe').contentDocument.body.innerText.includes('Admin form fields')`));
  if(process.env.BLOG_EDITOR_SCREENSHOT==="1"){
    await page("Emulation.setDeviceMetricsOverride",{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
    await until(`document.querySelector('iframe')?.dataset.loaded === 'true'`);
    await evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))`);
    const screenshot=await page("Page.captureScreenshot",{format:"jpeg",quality:80});
    await writeFile("/tmp/ceeda-blog-editor.jpg",Buffer.from(screenshot.data,"base64"));
  }
  await evaluate(`document.querySelector('[data-testid="button-publish"]').click()`);
  await until(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Publish now')`);
  await evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Publish now').click()`);
  await until(`fetch('/api/admin/blog',{credentials:'include'}).then(r=>r.json()).then(posts=>posts.some(p=>p.draft.slug===${JSON.stringify(slug)} && p.published))`);
  const browserPost=(await request("admin/blog")).data.find((p:any)=>p.draft.slug===slug);
  assert.ok(browserPost?.published);postId=browserPost.id;
  assert.ok((await(await fetch(origin+"/blog/"+slug)).text()).includes(editorialFixture?expectedText:"Created through the admin editor."));
  console.log("PASS: authenticated admin UI, imports, safe HTML, draft isolation, publish, conflict, feeds, unpublish, delete");
}finally{
  socket?.close();browser?.kill();
  if(postId)await db.delete(blogPostsTable).where(eq(blogPostsTable.id,postId));
  await db.delete(blogPostsTable).where(eq(blogPostsTable.slug,slug));
  await db.delete(usersTable).where(eq(usersTable.id,id));
  if(uploadedImage){
    const [bucket,...prefix]=process.env.PRIVATE_OBJECT_DIR!.replace(/^\/+/,"").split("/");
    await objectStorageClient.bucket(bucket).file([...prefix,"blog-media","development",uploadedImage.split("/").pop()].join("/")).delete().catch(()=>{});
    for(const url of importedImages) await objectStorageClient.bucket(bucket).file([...prefix,"blog-media","development",url.split("/").pop()].join("/")).delete().catch(()=>{});
  }
  if(profile)await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});
}
process.exit(0);
