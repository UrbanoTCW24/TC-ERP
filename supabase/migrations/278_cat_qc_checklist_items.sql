-- 278 — Catálogo de checklist de Control de Calidad (por tecnología / marca / modelo).

CREATE TABLE IF NOT EXISTS public.cat_qc_checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  technology_ids uuid[] NOT NULL DEFAULT '{}',
  brand_ids uuid[] NOT NULL DEFAULT '{}',
  model_ids uuid[] NOT NULL DEFAULT '{}',
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS cat_qc_checklist_items_active_sort_idx
  ON public.cat_qc_checklist_items (active, sort_order, name);

ALTER TABLE public.cat_qc_checklist_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cat_qc_checklist_items_read ON public.cat_qc_checklist_items;
CREATE POLICY cat_qc_checklist_items_read ON public.cat_qc_checklist_items
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS cat_qc_checklist_items_write ON public.cat_qc_checklist_items;
CREATE POLICY cat_qc_checklist_items_write ON public.cat_qc_checklist_items
  FOR ALL TO authenticated
  USING (
    public.app_is_admin()
    OR public.app_has_role('admin')
    OR public.app_has_role('supervisor')
  )
  WITH CHECK (
    public.app_is_admin()
    OR public.app_has_role('admin')
    OR public.app_has_role('supervisor')
  );

-- Semilla de los 4 ítems actuales (aplican a todo el equipo: arrays vacíos).
INSERT INTO public.cat_qc_checklist_items (name, sort_order)
SELECT v.name, v.sort_order
FROM (
  VALUES
    ('Cambio de Etiqueta', 10),
    ('Sello de Seguridad', 20),
    ('Check List', 30),
    ('Datos Legibles', 40)
) AS v(name, sort_order)
WHERE NOT EXISTS (
  SELECT 1 FROM public.cat_qc_checklist_items c WHERE lower(c.name) = lower(v.name)
);
