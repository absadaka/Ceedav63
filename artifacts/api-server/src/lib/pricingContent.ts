import { db, pricingContentTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { UpdatePricingContentBody } from "@workspace/api-zod";
import { pricingReadCache } from "./pricingReadCache";

export async function readPricingContent() {
  const [row] = await db.select().from(pricingContentTable).where(eq(pricingContentTable.id, "public")).limit(1);
  return UpdatePricingContentBody.parse(row?.content ?? { shared_features: null, plan_features: {} });
}

export async function savePricingContent(input: unknown) {
  const content = UpdatePricingContentBody.parse(input);
  const lists = [content.shared_features ?? [], ...Object.values(content.plan_features)];
  for (const list of lists) {
    const seen = new Set<string>();
    for (const feature of list) {
      feature.text = feature.text.trim();
      const key = feature.text.toLowerCase();
      if (!key || seen.has(key)) throw new Error("Feature names must be non-empty and unique within each section.");
      seen.add(key);
    }
  }
  await db.insert(pricingContentTable).values({ id: "public", content })
    .onConflictDoUpdate({ target: pricingContentTable.id, set: { content, updated_at: new Date() } });
  pricingReadCache.clear();
  return content;
}
