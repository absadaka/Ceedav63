/**
 * Extract a structured editorial handoff, not its surrounding instructions.
 * Ordinary Markdown continues through the normal importer unchanged.
 */
export function extractEditorialArticle(input: string): Record<string, unknown> | null {
  const text = input.replace(/\r\n?/g, "\n");
  const fieldsHeading = /^##\s+Admin form fields\s*$/im.exec(text);
  const contentHeading = /^##\s+(?:Content|Article content)\b[^\n]*$/im.exec(text);
  if (!fieldsHeading || !contentHeading) return null;
  const fields = text.slice(fieldsHeading.index + fieldsHeading[0].length, contentHeading.index);
  const values = new Map<string, string>();
  for (const match of fields.matchAll(/^\*\*([^*\n]+)\*\*[^\n]*\n\s*```[^\n]*\n([\s\S]*?)^```[ \t]*$/gm)) {
    values.set(match[1].replace(/:$/, "").trim().toLowerCase(), match[2].trim());
  }
  const contentTail = text.slice(contentHeading.index + contentHeading[0].length);
  const content = /^```(?:markdown|md)?[ \t]*\n([\s\S]*?)^```[ \t]*$/m.exec(contentTail);
  const title = values.get("title");
  if (!title || !content) {
    throw new Error("This file contains publishing instructions, but its Title or fenced article Content is missing. Import the article Markdown instead.");
  }
  let body = content[1].trim();
  const afterContent = contentTail.slice(content.index + content[0].length);
  const faqHeading = /^##\s+FAQ\b[^\n]*$/im.exec(afterContent);
  if (faqHeading) {
    const faqTail = afterContent.slice(faqHeading.index + faqHeading[0].length);
    const section = faqTail.split(/^##\s+/m)[0];
    const answers: string[] = [];
    for (const match of section.matchAll(/^\*\*Q\d+\*\*\s*\n```[^\n]*\n([\s\S]*?)^```\s*\n```[^\n]*\n([\s\S]*?)^```[ \t]*$/gm)) {
      answers.push(`### ${match[1].trim()}\n\n${match[2].trim()}`);
    }
    if (answers.length) body += "\n\n## FAQ\n\n" + answers.join("\n\n");
  }
  return {
    title, body, slug: values.get("slug"),
    description: values.get("meta description") || values.get("description") || values.get("excerpt"),
    category: values.get("category"), author: values.get("author"),
    tags: values.get("tags")?.split(",").map(tag => tag.trim()).filter(Boolean),
    heroAlt: values.get("hero alt text"), ogTitle: values.get("og title") || values.get("meta title"),
    ogDescription: values.get("og description"),
    // Photo-page links and "upload IMAGE 1" are instructions, not actual image assets.
  };
}
