-- Additive relationship only: existing tenant rows and legacy columns remain intact.
CREATE TABLE IF NOT EXISTS public.tenant_shop_categories (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  category_key text NOT NULL,
  PRIMARY KEY (tenant_id, category_key),
  CONSTRAINT tenant_shop_categories_key_check CHECK (category_key IN (
    'general_auto_repair', 'auto_mechanical', 'bodywork_painting', 'tires_wheel_services',
    'electrical_battery', 'car_care_detailing', 'ev_hybrid_specialists',
    'mobile_mechanics', 'motorcycle_repair'
  ))
);
--> statement-breakpoint
-- Older installations may have stored a single category. Copy known values
-- without deleting, rewriting, or guessing any legacy tenant information.
DO $$
DECLARE legacy_column text;
BEGIN
  FOREACH legacy_column IN ARRAY ARRAY['shop_category', 'shop_type', 'business_type']
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'tenants' AND column_name = legacy_column)
    THEN
      EXECUTE format($migration$
        INSERT INTO public.tenant_shop_categories (tenant_id, category_key)
        SELECT id, mapped FROM (
          SELECT id, CASE regexp_replace(lower(trim(%I::text)), '[^a-z0-9]+', '_', 'g')
            WHEN 'general_auto_repair' THEN 'general_auto_repair'
            WHEN 'multi_service' THEN 'general_auto_repair'
            WHEN 'auto_mechanical' THEN 'auto_mechanical'
            WHEN 'body_fixing' THEN 'bodywork_painting'
            WHEN 'bodywork_painting' THEN 'bodywork_painting'
            WHEN 'tires' THEN 'tires_wheel_services'
            WHEN 'tires_wheels' THEN 'tires_wheel_services'
            WHEN 'tires_wheel_services' THEN 'tires_wheel_services'
            WHEN 'electrical_battery' THEN 'electrical_battery'
            WHEN 'auto_care' THEN 'car_care_detailing'
            WHEN 'auto_detailing' THEN 'car_care_detailing'
            WHEN 'car_care_detailing' THEN 'car_care_detailing'
            WHEN 'ev_hybrid_specialists' THEN 'ev_hybrid_specialists'
            WHEN 'mobile_mechanics' THEN 'mobile_mechanics'
            WHEN 'motorcycle_repair' THEN 'motorcycle_repair'
          END AS mapped FROM public.tenants
        ) legacy WHERE mapped IS NOT NULL
        ON CONFLICT DO NOTHING
      $migration$, legacy_column);
    END IF;
  END LOOP;
END $$;
