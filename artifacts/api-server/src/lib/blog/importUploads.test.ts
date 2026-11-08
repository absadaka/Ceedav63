import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { importDocument,compile,normalizeDraft } from "./content";
const require=createRequire(import.meta.url);
const JSZip=createRequire(require.resolve("mammoth"))("jszip");
test("editorial handoff imports only customer-facing winter article and FAQ", async () => {
  const file = readFileSync(new URL("../../../../../attached_assets/02-winter-car-maintenance-checklist_1794107534864.md", import.meta.url));
  for (const content of [file.toString(), file.toString().replace(/\n/g, "\r\n")]) {
    const draft = await importDocument("winter.md", Buffer.from(content));
    assert.equal(draft.title, "Winter Car Maintenance: 5 Checks Every Repair Shop Should Do");
    assert.equal(draft.slug, "winter-car-maintenance-checklist");
    assert.match(draft.description, /^A simple winter car maintenance checklist/);
    assert.equal(draft.tags.length, 6);
    assert.equal(draft.heroImage, "");
    assert.match(draft.heroAlt, /^Red car/);
    const article = compile(draft);
    assert.equal(article.faq.length, 3);
    assert.match(article.html, /Battery: test it before the cold does/);
    assert.doesNotMatch(article.html, /Ceeda Blog — Article|Admin form fields|Copy each box|SEO \/ GEO|upload.*IMAGE 1|Pexels license|```markdown/);
  }
});
test("Word export text imports without embedded images",async()=>{
  const zip=new JSZip();
  zip.file("[Content_Types].xml",`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  zip.file("_rels/.rels",`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("word/document.xml",`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Word article content</w:t></w:r></w:p></w:body></w:document>`);
  const draft=await importDocument("word-export.docx",await zip.generateAsync({type:"nodebuffer"}));
  assert.ok(draft.body.includes("Word article content"));
});
test("reject unsupported files and conversation archives",async()=>{
  await assert.rejects(importDocument("x.pdf",Buffer.from("pdf")));
  await assert.rejects(importDocument("x.json",Buffer.from('{"conversations":[]}')));
  await assert.rejects(importDocument("x.md",Buffer.from('---javascript\n({title:"must not execute"})\n---\nText')),/Executable frontmatter/);
});
test("strip executable content but retain readable article and FAQ",()=>{
  const post=compile(normalizeDraft({title:"Safety",body:'<script>bad()</script><a href="javascript:alert(1)">Link</a><iframe src=x></iframe>\n\n## FAQ\n\n### Question?\n\nAnswer paragraph.'}));
  assert.ok(!post.html.includes("javascript:"));
  assert.ok(!post.html.includes("<iframe"));
  assert.ok(!post.html.includes("<script"));
  assert.deepEqual(post.faq,[{question:"Question?",answer:"Answer paragraph."}]);
});
