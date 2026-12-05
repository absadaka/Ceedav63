/** Stable category keys; labels are the user-approved CEEDA signup taxonomy. */
export const WORKSHOP_CATEGORIES = [
  { key: "general_auto_repair", label: "General Auto Repair" },
  { key: "auto_mechanical", label: "Auto Mechanical" },
  { key: "bodywork_painting", label: "Bodywork & Painting" },
  { key: "tires_wheel_services", label: "Tires & Wheel Services" },
  { key: "electrical_battery", label: "Electrical & Battery" },
  { key: "car_care_detailing", label: "Car Care & Detailing" },
  { key: "ev_hybrid_specialists", label: "EV & Hybrid Specialists" },
  { key: "mobile_mechanics", label: "Mobile Mechanics" },
  { key: "motorcycle_repair", label: "Motorcycle Repair" },
] as const;
export type ShopCategoryKey = typeof WORKSHOP_CATEGORIES[number]["key"];
export const SHOP_CATEGORY_KEYS = WORKSHOP_CATEGORIES.map(category => category.key);
export const LEGACY_SHOP_CATEGORY_KEYS: Record<string, ShopCategoryKey> = {
  auto_mechanical: "auto_mechanical", body_fixing: "bodywork_painting",
  tires: "tires_wheel_services", electrical_battery: "electrical_battery",
  auto_care: "car_care_detailing", multi_service: "general_auto_repair",
};
