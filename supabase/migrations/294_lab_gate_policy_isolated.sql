-- 294: Política TC-LAB (Fase 1.4) — **SOLO entorno aislado/staging hasta aprobación explícita. No aplicar en prod sin gate.**
-- Patrón versionado alineado a hr_policies_versions.

CREATE TABLE IF NOT EXISTS public.lab_gate_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version integer NOT NULL,
  is_active boolean NOT NULL DEFAULT false,
  general_obligation_enabled boolean NOT NULL DEFAULT false,
  enforcement_mode text NOT NULL DEFAULT 'informational'
    CHECK (enforcement_mode IN ('informational', 'mandatory')),
  effective_from date NOT NULL DEFAULT '2026-11-29',
  transactional_gate_authorized boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_by_name text,
  change_reason text NOT NULL DEFAULT 'initial_seed',
  CONSTRAINT lab_gate_settings_version_unique UNIQUE (version)
);

CREATE TABLE IF NOT EXISTS public.lab_gate_technology_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  settings_id uuid NOT NULL REFERENCES public.lab_gate_settings (id) ON DELETE CASCADE,
  technology_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  CONSTRAINT lab_gate_tech_settings_technology_unique UNIQUE (settings_id, technology_id),
  CONSTRAINT lab_gate_tech_catalog_only CHECK (
    technology_id IN (
      '301ed19a-1bf6-4745-bdfe-fe8b97b625b2',
      'cdb3b1eb-3cac-43f8-aadb-288f24d02fd7',
      '5a9cf06e-182e-4d77-9b34-c58c8a5f4e2f'
    )
  )
);

CREATE TABLE IF NOT EXISTS public.lab_gate_operation_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  settings_id uuid NOT NULL REFERENCES public.lab_gate_settings (id) ON DELETE CASCADE,
  operation_code text NOT NULL,
  block_when_mandatory boolean NOT NULL DEFAULT false,
  CONSTRAINT lab_gate_op_settings_code_unique UNIQUE (settings_id, operation_code),
  CONSTRAINT lab_gate_op_code_allowed CHECK (
    operation_code IN (
      'GATE:INITIAL_DIAGNOSTIC',
      'GATE:QUALITY_CONTROL',
      'GATE:DISPATCH',
      'WORKSHOP:REPARACIÓN COMPLETADA',
      'WORKSHOP:REACONDICIONADO COMPLETADO',
      'WORKSHOP:CONTROL DE CALIDAD COMPLETADO'
    )
  )
);

CREATE TABLE IF NOT EXISTS public.lab_gate_policy_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  settings_id uuid REFERENCES public.lab_gate_settings (id) ON DELETE SET NULL,
  version integer NOT NULL,
  actor_id uuid,
  actor_name text,
  action text NOT NULL,
  change_reason text NOT NULL,
  previous_snapshot jsonb,
  new_snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS lab_gate_settings_active_idx ON public.lab_gate_settings (is_active) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS lab_gate_policy_audit_created_idx ON public.lab_gate_policy_audit (created_at DESC);

ALTER TABLE public.lab_gate_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_gate_technology_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_gate_operation_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_gate_policy_audit ENABLE ROW LEVEL SECURITY;

-- Lectura: authenticated (autorización fina en API).
DROP POLICY IF EXISTS lab_gate_settings_read_authenticated ON public.lab_gate_settings;
CREATE POLICY lab_gate_settings_read_authenticated ON public.lab_gate_settings
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS lab_gate_technology_policies_read ON public.lab_gate_technology_policies;
CREATE POLICY lab_gate_technology_policies_read ON public.lab_gate_technology_policies
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS lab_gate_operation_policies_read ON public.lab_gate_operation_policies;
CREATE POLICY lab_gate_operation_policies_read ON public.lab_gate_operation_policies
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS lab_gate_policy_audit_read ON public.lab_gate_policy_audit;
CREATE POLICY lab_gate_policy_audit_read ON public.lab_gate_policy_audit
  FOR SELECT TO authenticated USING (true);

-- Escritura: solo service_role + API server (sin política INSERT authenticated abierta).
GRANT SELECT ON public.lab_gate_settings, public.lab_gate_technology_policies,
  public.lab_gate_operation_policies, public.lab_gate_policy_audit TO authenticated;
GRANT ALL ON public.lab_gate_settings, public.lab_gate_technology_policies,
  public.lab_gate_operation_policies, public.lab_gate_policy_audit TO service_role;

-- Seed estado inicial seguro (idempotente)
DO $$
DECLARE
  v_exists boolean;
  v_id uuid;
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.lab_gate_settings LIMIT 1) INTO v_exists;
  IF v_exists THEN
    RETURN;
  END IF;

  INSERT INTO public.lab_gate_settings (
    version, is_active, general_obligation_enabled, enforcement_mode,
    effective_from, transactional_gate_authorized, change_reason, created_by_name
  ) VALUES (
    1, true, false, 'informational', '2026-11-29', false,
    'Fase 1.4 seed — informativo, obligatoriedad global desactivada', 'system'
  ) RETURNING id INTO v_id;

  INSERT INTO public.lab_gate_technology_policies (settings_id, technology_id, enabled)
  VALUES
    (v_id, '301ed19a-1bf6-4745-bdfe-fe8b97b625b2', true),
    (v_id, 'cdb3b1eb-3cac-43f8-aadb-288f24d02fd7', true),
    (v_id, '5a9cf06e-182e-4d77-9b34-c58c8a5f4e2f', true);

  INSERT INTO public.lab_gate_operation_policies (settings_id, operation_code, block_when_mandatory)
  VALUES
    (v_id, 'GATE:INITIAL_DIAGNOSTIC', false),
    (v_id, 'GATE:QUALITY_CONTROL', false),
    (v_id, 'GATE:DISPATCH', false),
    (v_id, 'WORKSHOP:REPARACIÓN COMPLETADA', false),
    (v_id, 'WORKSHOP:REACONDICIONADO COMPLETADO', false),
    (v_id, 'WORKSHOP:CONTROL DE CALIDAD COMPLETADO', false);

  INSERT INTO public.lab_gate_policy_audit (
    settings_id, version, actor_name, action, change_reason, new_snapshot
  ) VALUES (
    v_id, 1, 'system', 'SEED', 'initial_safe_state',
    jsonb_build_object(
      'general_obligation_enabled', false,
      'enforcement_mode', 'informational',
      'transactional_gate_authorized', false
    )
  );
END $$;

NOTIFY pgrst, 'reload schema';