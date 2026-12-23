-- Catálogos CAC/PX: RLS existía pero faltaba GRANT (42501 en PostgREST autenticado).
-- Solo authenticated: /recepcion usa cliente con sesión. RLS sigue acotando filas y escrituras.

REVOKE ALL ON TABLE public.logistics_carriers FROM anon;
REVOKE ALL ON TABLE public.px_providers FROM anon;

GRANT SELECT ON TABLE public.logistics_carriers TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.logistics_carriers TO authenticated;

GRANT SELECT ON TABLE public.px_providers TO authenticated;