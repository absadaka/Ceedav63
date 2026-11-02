import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { importDocument,compile,normalizeDraft } from "./content";
const require=createRequire(import.meta.url);
const JSZip=createRequire(require.resolve("mammoth"))("jszip");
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
