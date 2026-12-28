-- DSP-PERF-001: lecturas INVOKER del historial requieren SELECT en tablas base (RLS sigue aplicando).

GRANT SELECT ON TABLE public.dispatches TO authenticated;
GRANT SELECT ON TABLE public.dispatch_items TO authenticated;
GRANT SELECT ON TABLE public.series TO authenticated;
GRANT SELECT ON TABLE public.boxes TO authenticated;
GRANT SELECT ON TABLE public.brands TO authenticated;
GRANT SELECT ON TABLE public.models TO authenticated;