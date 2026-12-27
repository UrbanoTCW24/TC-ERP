-- QA aislado: enriquecimiento CENAM en Node (JWT) lee catálogos vía PostgREST.
GRANT SELECT ON public.models, public.brands, public.technologies, public.series TO authenticated;
GRANT SELECT ON public.cat_diagnostics, public.cat_repairs, public.service_orders TO authenticated;