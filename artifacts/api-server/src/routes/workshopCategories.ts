import { Router } from "express";
import { GetWorkshopCategoriesResponse } from "@workspace/api-zod";
import type { AuthRequest } from "../middleware/requireTenant.js";
import { workshopCategoriesForTenant } from "../services/workshopCategories.js";

const router = Router();
router.get("/workshop/categories", async (req: AuthRequest, res) => {
  if (!req.tenant || !req.user || req.user.tenantId !== req.tenant.id) {
    res.status(401).json({ error: "Workshop sign-in required." });
    return;
  }
  const categories = await workshopCategoriesForTenant(req.tenant.id);
  res.json(GetWorkshopCategoriesResponse.parse({ tenant_id: req.tenant.id, categories }));
});
export default router;
