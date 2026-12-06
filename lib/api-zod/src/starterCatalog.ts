import { WORKSHOP_CATEGORIES, type ShopCategoryKey } from "./workshopCategories";

type Service = readonly [name: string, usd: number, minutes: number];
type Material = readonly [name: string, usd: number];
type Specialty = { services: readonly Service[]; materials: readonly Material[] };

/** Illustrative retail starting estimates, not surveyed averages or live FX.
 * Service amounts are labour only; material amounts are per item/unit named.
 * No vehicle-specific compatibility, inventory quantity or tax is implied.
 */
export const STARTER_CATALOG: Record<ShopCategoryKey, Specialty> = {
  general_auto_repair: {
    services: [
      ["Engine oil change (labour)", 30, 30], ["Vehicle safety inspection", 60, 60],
      ["Brake pad replacement (per axle, labour)", 65, 60], ["Battery replacement (labour)", 25, 30],
      ["Engine diagnostic scan", 45, 45], ["Engine air filter replacement (labour)", 15, 15],
      ["Coolant flush (labour)", 55, 60], ["Spark plug replacement (labour)", 50, 60],
      ["Drive belt replacement (labour)", 55, 60], ["A/C performance check", 35, 30],
      ["Cabin air filter replacement (labour)", 15, 15], ["Brake fluid replacement (labour)", 45, 45],
      ["Wiper blade replacement (labour)", 10, 15], ["Suspension inspection", 35, 30],
      ["Transmission fluid service (labour)", 90, 90],
    ],
    materials: [
      ["Synthetic engine oil (1 litre)", 12], ["Engine oil filter (each)", 12],
      ["Engine air filter (each)", 20], ["Cabin air filter (each)", 18],
      ["Brake pads (one axle set)", 55], ["12V starter battery (each)", 120],
      ["Engine coolant (1 litre)", 8], ["Spark plug (each)", 10],
      ["Drive belt (each)", 30], ["Brake fluid (500 ml)", 9],
      ["Wiper blade (each)", 15], ["Transmission fluid (1 litre)", 15],
      ["Radiator hose (each)", 25], ["Fuel filter (each)", 22], ["Drain plug washer (each)", 1],
    ],
  },
  auto_mechanical: {
    services: [
      ["Engine oil change (labour)", 30, 30], ["Engine diagnostic scan", 45, 45],
      ["Brake pad replacement (per axle, labour)", 65, 60], ["Coolant flush (labour)", 55, 60],
      ["Spark plug replacement (labour)", 50, 60], ["Drive belt replacement (labour)", 55, 60],
      ["Transmission fluid service (labour)", 90, 90], ["Shock absorber replacement (per pair, labour)", 130, 120],
      ["Water pump replacement (labour)", 160, 180], ["Engine mount replacement (labour)", 100, 120],
      ["Clutch replacement (labour)", 300, 360], ["Timing belt replacement (labour)", 250, 300],
      ["Thermostat replacement (labour)", 70, 90], ["Compression test", 65, 60],
      ["Fuel filter replacement (labour)", 35, 45],
    ],
    materials: [
      ["Synthetic engine oil (1 litre)", 12], ["Engine oil filter (each)", 12],
      ["Brake pads (one axle set)", 55], ["Engine coolant (1 litre)", 8],
      ["Spark plug (each)", 10], ["Drive belt (each)", 30],
      ["Transmission fluid (1 litre)", 15], ["Shock absorber (each)", 80],
      ["Water pump (each)", 90], ["Engine mount (each)", 65],
      ["Clutch kit (one set)", 220], ["Timing belt kit (one set)", 150],
      ["Engine thermostat (each)", 35], ["Fuel filter (each)", 22], ["Valve cover gasket (each)", 30],
    ],
  },
  bodywork_painting: {
    services: [
      ["Panel dent repair (per panel, labour)", 120, 120], ["Paintless dent removal (per dent)", 80, 90],
      ["Bumper repair (labour)", 100, 120], ["Panel repaint (per panel, labour)", 160, 180],
      ["Scratch touch-up (per area, labour)", 45, 60], ["Paint colour matching", 40, 45],
      ["Panel sanding and preparation (labour)", 60, 90], ["Body panel alignment (labour)", 85, 90],
      ["Rust spot repair (labour)", 100, 120], ["Post-paint polishing (per panel, labour)", 35, 45],
      ["Bumper removal and refitting (labour)", 60, 60], ["Plastic bumper welding (labour)", 75, 90],
      ["Stone chip repair (per area, labour)", 40, 45], ["Paint blending (per panel, labour)", 90, 120],
      ["Underbody protective coating (labour)", 100, 120],
    ],
    materials: [
      ["Automotive basecoat paint (1 litre)", 55], ["Clear coat (1 litre)", 35],
      ["Paint hardener (500 ml)", 20], ["Automotive primer (1 litre)", 25],
      ["Body filler (1 kg)", 15], ["Sanding discs (pack of 10)", 12],
      ["Masking tape (one roll)", 4], ["Masking film (one roll)", 15],
      ["Paint thinner (1 litre)", 10], ["Panel seam sealer (one tube)", 12],
      ["Plastic adhesion promoter (400 ml)", 15], ["Rust converter (500 ml)", 18],
      ["Underbody coating (1 litre)", 20], ["Polishing compound (500 ml)", 18],
      ["Bumper retaining clip (each)", 2],
    ],
  },
  tires_wheel_services: {
    services: [
      ["Tire fitting (per wheel, labour)", 12, 20], ["Wheel balancing (per wheel, labour)", 10, 20],
      ["Four-wheel alignment (labour)", 50, 45], ["Tire rotation (set of four, labour)", 20, 30],
      ["Puncture repair (per tire, labour)", 15, 30], ["TPMS sensor replacement (labour)", 15, 30],
      ["TPMS relearn", 20, 30], ["Wheel valve replacement (labour)", 8, 15],
      ["Wheel inspection (set of four)", 15, 30], ["Wheel bead reseal (per wheel, labour)", 18, 30],
      ["Wheel stud replacement (labour)", 25, 30], ["Tire pressure adjustment (set of four)", 5, 15],
      ["Spare wheel fitting (labour)", 15, 20], ["Wheel vibration diagnosis", 35, 45],
      ["TPMS sensor battery diagnosis", 15, 20],
    ],
    materials: [
      ["Passenger car tire (each, indicative size)", 90], ["TPMS sensor (each)", 35],
      ["Rubber tire valve (each)", 2], ["Adhesive wheel weights (one strip)", 3],
      ["Tire repair patch (each)", 2], ["Tire repair plug (each)", 1],
      ["Tire bead sealant (250 ml)", 8], ["Tire mounting lubricant (1 kg)", 10],
      ["Wheel nut (each)", 3], ["Valve core (each)", 1],
      ["Wheel stud (each)", 5], ["Valve cap (each)", 1], ["TPMS service kit (one set)", 8],
      ["Clip-on wheel weights (one strip)", 3], ["Tire inner tube (each)", 15],
    ],
  },
  electrical_battery: {
    services: [
      ["Battery health test", 15, 20], ["Battery replacement (labour)", 25, 30],
      ["Charging system diagnosis", 40, 45], ["Starter motor replacement (labour)", 90, 90],
      ["Alternator replacement (labour)", 100, 120], ["Wiring fault diagnosis (first hour)", 60, 60],
      ["Parasitic battery drain test", 65, 90], ["Headlamp bulb replacement (labour)", 15, 20],
      ["Fuse and relay diagnosis", 25, 30], ["Engine diagnostic scan", 45, 45],
      ["Battery registration and coding", 30, 30], ["Tail lamp bulb replacement (labour)", 12, 20],
      ["Battery terminal cleaning", 15, 20], ["Window motor replacement (labour)", 65, 90],
      ["Horn fault diagnosis", 25, 30],
    ],
    materials: [
      ["12V starter battery (each)", 120], ["AGM 12V battery (each)", 190],
      ["Starter motor (each)", 140], ["Alternator (each)", 180],
      ["Automotive fuse (each)", 1], ["Automotive relay (each)", 8],
      ["Headlamp bulb (each)", 12], ["Battery terminal clamp (each)", 5],
      ["Automotive wire (1 metre)", 2], ["Heat-shrink connector (pack of 10)", 5],
      ["Tail lamp bulb (each)", 5], ["Window regulator motor (each)", 75],
      ["Vehicle horn (each)", 20], ["Battery terminal protector (pair)", 4],
      ["Electrical insulation tape (one roll)", 3],
    ],
  },
  car_care_detailing: {
    services: [
      ["Exterior hand wash", 15, 30], ["Interior vacuum and wipe-down", 20, 45],
      ["Interior deep cleaning", 90, 180], ["Seat shampoo (full set)", 65, 120],
      ["Single-stage paint polishing", 130, 240], ["Two-stage paint correction", 240, 360],
      ["Ceramic coating application (labour)", 250, 360], ["Headlight restoration (pair)", 50, 90],
      ["Leather cleaning and conditioning", 55, 90], ["Exterior wax application", 40, 60],
      ["Engine bay cleaning", 35, 45], ["Wheel deep cleaning (set of four)", 30, 45],
      ["Glass water-repellent treatment", 30, 45], ["Odour removal treatment", 45, 60],
      ["Exterior plastic trim restoration", 35, 60],
    ],
    materials: [
      ["pH-neutral car shampoo (1 litre)", 12], ["Microfiber cloth (each)", 3],
      ["Detailing clay bar (100 g)", 10], ["Polishing compound (500 ml)", 18],
      ["Finishing polish (500 ml)", 18], ["Ceramic coating kit (30 ml)", 60],
      ["Upholstery cleaner (1 litre)", 12], ["Leather conditioner (500 ml)", 15],
      ["Carnauba wax (200 g)", 20], ["Foam polishing pad (each)", 8],
      ["Wheel cleaner (1 litre)", 12], ["Glass cleaner (500 ml)", 8],
      ["Tire dressing (500 ml)", 10], ["All-purpose cleaner (1 litre)", 10],
      ["Trim restorer (250 ml)", 15],
    ],
  },
  ev_hybrid_specialists: {
    services: [
      ["EV and hybrid diagnostic scan", 80, 60], ["Traction battery health assessment", 100, 90],
      ["Charging system diagnosis", 40, 45], ["Charge port inspection", 45, 45],
      ["High-voltage isolation test", 100, 90], ["Inverter cooling system service (labour)", 80, 90],
      ["Hybrid cooling fan cleaning", 55, 60], ["EV brake service (per axle, labour)", 65, 60],
      ["EV reduction gear fluid change (labour)", 65, 60], ["EV cabin filter replacement (labour)", 20, 30],
      ["EV 12V battery replacement (labour)", 30, 30], ["EV thermal management diagnosis", 85, 90],
      ["Charging cable inspection", 30, 30], ["Regenerative braking diagnosis", 65, 60],
      ["EV suspension inspection", 40, 45],
    ],
    materials: [
      ["EV-compatible coolant (1 litre)", 15], ["EV reduction gear fluid (1 litre)", 22],
      ["EV cabin filter (each)", 25], ["EV brake pads (one axle set)", 75],
      ["EV wiper blade (each)", 18], ["Electrical contact cleaner (400 ml)", 10],
      ["Hybrid battery fan filter (each)", 20], ["Charge port dust cap (each)", 12],
      ["EV coolant hose clamp (each)", 4], ["Dielectric grease (100 g)", 9],
      ["EV-compatible 12V battery (each)", 160], ["Brake fluid (500 ml)", 9],
      ["EV coolant hose (each)", 35], ["Charge port seal (each)", 18],
      ["Brake caliper service kit (one set)", 25],
    ],
  },
  mobile_mechanics: {
    services: [
      ["Mobile call-out (local area)", 35, 30], ["On-site vehicle safety inspection", 60, 60],
      ["Mobile engine diagnostic scan", 50, 45], ["Roadside jump start", 30, 30],
      ["Battery replacement (labour)", 25, 30], ["Engine oil change (labour)", 30, 30],
      ["Brake pad replacement (per axle, labour)", 65, 60], ["Spare wheel fitting (labour)", 25, 30],
      ["Engine air filter replacement (labour)", 15, 15], ["Spark plug replacement (labour)", 50, 60],
      ["Mobile battery health test", 20, 20], ["On-site wiper replacement (labour)", 10, 15],
      ["On-site coolant leak inspection", 35, 45], ["Mobile bulb replacement (labour)", 15, 20],
      ["Pre-purchase mobile inspection", 90, 90],
    ],
    materials: [
      ["12V starter battery (each)", 120], ["Synthetic engine oil (1 litre)", 12],
      ["Engine oil filter (each)", 12], ["Engine air filter (each)", 20],
      ["Brake pads (one axle set)", 55], ["Spark plug (each)", 10],
      ["Engine coolant (1 litre)", 8], ["Automotive fuse (each)", 1],
      ["Wiper blade (each)", 15], ["Battery terminal clamp (each)", 5],
      ["Headlamp bulb (each)", 12], ["Drive belt (each)", 30], ["Brake fluid (500 ml)", 9],
      ["Tire repair plug (each)", 1], ["Radiator hose (each)", 25],
    ],
  },
  motorcycle_repair: {
    services: [
      ["Motorcycle oil and filter change (labour)", 25, 30], ["Motorcycle safety inspection", 40, 45],
      ["Chain cleaning and adjustment", 20, 30], ["Chain and sprocket replacement (labour)", 55, 60],
      ["Motorcycle brake pad replacement (per caliper, labour)", 25, 30], ["Motorcycle tire fitting (per wheel, labour)", 20, 30],
      ["Motorcycle valve clearance check (labour)", 100, 120], ["Motorcycle spark plug replacement (labour)", 25, 30],
      ["Motorcycle battery replacement (labour)", 15, 20], ["Motorcycle fork oil service (labour)", 80, 90],
      ["Motorcycle brake fluid replacement (labour)", 30, 45], ["Motorcycle air filter replacement (labour)", 15, 20],
      ["Motorcycle diagnostic scan", 35, 30], ["Motorcycle clutch adjustment", 20, 30],
      ["Motorcycle wheel balancing (per wheel)", 15, 20],
    ],
    materials: [
      ["Motorcycle engine oil (1 litre)", 14], ["Motorcycle oil filter (each)", 10],
      ["Motorcycle chain (each)", 65], ["Motorcycle sprocket set (one set)", 50],
      ["Motorcycle brake pads (one caliper set)", 25], ["Motorcycle tire (each)", 70],
      ["Motorcycle spark plug (each)", 10], ["Motorcycle 12V battery (each)", 55],
      ["Motorcycle fork oil (1 litre)", 15], ["Motorcycle chain lubricant (400 ml)", 10],
      ["Motorcycle air filter (each)", 20], ["Motorcycle brake fluid (500 ml)", 9],
      ["Motorcycle clutch cable (each)", 18], ["Motorcycle fork seal (pair)", 25],
      ["Motorcycle indicator bulb (each)", 4],
    ],
  },
};

/** Fixed illustrative conversion factors, deliberately not presented as live FX.
 * Round to cents to match CEEDA's existing numeric(12,2) monetary storage.
 */
export const STARTER_CURRENCY_FACTORS: Readonly<Record<string, number>> = {
  USD: 1, AED: 3.6725, SAR: 3.75, KWD: 0.307, BHD: 0.376,
  QAR: 3.64, OMR: 0.385, EUR: 0.92, GBP: 0.79, EGP: 50,
};
export function starterPrice(usd: number, currency: string): string {
  const factor = STARTER_CURRENCY_FACTORS[currency];
  if (!factor) throw new Error(`No starter price estimate is available for ${currency}.`);
  return (Math.round(usd * factor * 100) / 100).toFixed(2);
}
export type StarterItem = {
  key: string; name: string; type: "labour" | "part";
  unit_price: string; duration_min: number; sku: string; description: string;
};
export function catalogIdentity(item: { name: string; type: string }): string {
  return `${item.type}:${item.name.trim().toLowerCase().replace(/\s+/g, " ")}`;
}
export function starterCatalog(categories: readonly ShopCategoryKey[], currency: string): StarterItem[] {
  const selected = new Set(categories);
  const unique = new Map<string, StarterItem>();
  const specialties = WORKSHOP_CATEGORIES
    .map((category, categoryIndex) => ({ ...category, categoryIndex }))
    .filter(category => selected.has(category.key));
  // Lists are ranked: take one highest-ranked unused item from each specialty per
  // round. Duplicates do not consume a specialty's turn or the 15-item allowance.
  for (const type of ["labour", "part"] as const) {
    const positions = new Map<ShopCategoryKey, number>();
    let count = 0;
    while (count < 15) {
      let added = false;
      for (const category of specialties) {
        const { categoryIndex } = category;
        const specialty = STARTER_CATALOG[category.key];
        const list = type === "labour" ? specialty.services : specialty.materials;
        let index = positions.get(category.key) ?? 0;
        while (index < list.length && unique.has(catalogIdentity({ name: list[index][0], type }))) index++;
        positions.set(category.key, index + 1);
        if (index >= list.length) continue;
        const [name, usd, minutes = 0] = list[index];
        const key = catalogIdentity({ name, type });
        unique.set(key, {
          key, name, type, duration_min: minutes, unit_price: starterPrice(usd, currency),
          sku: `START-${categoryIndex + 1}-${type === "labour" ? "S" : "P"}${String(index + 1).padStart(2, "0")}`,
          description: "Editable starter estimate, not a market average. Verify local pricing, unit and vehicle compatibility before quoting.",
        });
        added = true;
        count++;
        if (count === 15) break;
      }
      if (!added) break;
    }
  }
  return [...unique.values()];
}

/** Suggestions only: never creates quote lines, charges or inventory. */
export function commonCheckInServices(categories: readonly ShopCategoryKey[]): string[] {
  return starterCatalog(categories, "USD").filter(item => item.type === "labour").map(item => item.name);
}
