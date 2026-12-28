'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { FlaskConical, Save, AlertTriangle } from 'lucide-react';
import { ModulePage } from '@/components/module-page';
import { Button, Badge, notify, confirmDialog } from '@/components/ui';
import { apiFetch, readApiJson } from '@/lib/http/apiFetch';
import type { LabGatePolicyDto } from '@/modules/lab-certification/application/labGatePolicyService';

type AuditRow = {
  id: string;
  version: number;
  actor_name: string | null;
  action: string;
  change_reason: string;
  created_at: string;
};

export default function LabCertificationPolicyPage() {
  const [policy, setPolicy] = useState<LabGatePolicyDto | null>(null);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, aRes] = await Promise.all([
        apiFetch('/api/v1/admin/lab-gate-policy'),
        apiFetch('/api/v1/admin/lab-gate-policy/audit'),
      ]);
      const pJson = await readApiJson<{ policy: LabGatePolicyDto }>(pRes);
      const aJson = await readApiJson<{ audit: AuditRow[] }>(aRes);
      setPolicy(pJson.policy);
      setAudit(aJson.audit ?? []);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'No se pudo cargar la política TC-LAB');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patchPolicy = (partial: Partial<LabGatePolicyDto>) => {
    if (!policy) return;
    setPolicy({ ...policy, ...partial });
  };

  const toggleTech = (technologyId: string) => {
    if (!policy) return;
    setPolicy({
      ...policy,
      technologies: policy.technologies.map((t) =>
        t.technology_id === technologyId ? { ...t, enabled: !t.enabled } : t,
      ),
    });
  };

  const toggleOp = (code: string) => {
    if (!policy) return;
    setPolicy({
      ...policy,
      operations: policy.operations.map((o) =>
        o.operation_code === code ? { ...o, block_when_mandatory: !o.block_when_mandatory } : o,
      ),
    });
  };

  const handleSave = async () => {
    if (!policy) return;
  if (reason.trim().length < 3) {
      notify.error('Indique el motivo del cambio (mínimo 3 caracteres).');
      return;
    }

    const ok = await confirmDialog({
      title: 'Confirmar cambio de política TC-LAB',
      message: 'El cambio genera una nueva versión auditada. ¿Continuar?',
      confirmText: 'Guardar',
    });
    if (!ok) return;

    setSaving(true);
    try {
      await apiFetch('/api/v1/admin/lab-gate-policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expected_version: policy.version,
          general_obligation_enabled: policy.general_obligation_enabled,
          enforcement_mode: policy.enforcement_mode,
          effective_from: policy.effective_from,
          change_reason: reason.trim(),
          technologies: policy.technologies.map((t) => ({
            technology_id: t.technology_id,
            enabled: t.enabled,
          })),
          operations: policy.operations.map((o) => ({
            operation_code: o.operation_code,
            block_when_mandatory: o.block_when_mandatory,
          })),
        }),
      });
      notify.success('Política TC-LAB actualizada.');
      setReason('');
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Error al guardar');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModulePage title="Certificación de laboratorio" category="Configuración → Políticas operativas">
      <FlowBar />

      {loading ? (
        <p className="text-sm font-bold text-slate-600">Cargando política…</p>
      ) : null}

      {policy ? (
        <div className="space-y-6 max-w-4xl">
          <StatusBanner policy={policy} />

          <Section title="General">
            <div className="grid gap-4 sm:grid-cols-2">
              <Toggle
                label="Obligatoriedad global"
                hint="Desactivado = solo consulta informativa (estado inicial seguro)."
                checked={policy.general_obligation_enabled}
                onChange={(v) => patchPolicy({ general_obligation_enabled: v })}
              />
              <div>
                <label className="text-[11px] font-black uppercase text-slate-500">Modo</label>
                <select
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold"
                  value={policy.enforcement_mode}
                  onChange={(e) =>
                    patchPolicy({
                      enforcement_mode: e.target.value as 'informational' | 'mandatory',
                    })
                  }
                >
                  <option value="informational">Informativo</option>
                  <option value="mandatory">Obligatorio</option>
                </select>
              </div>
              <DateField
                label="Fecha de aplicación (GT)"
                value={policy.effective_from}
                onChange={(v) => patchPolicy({ effective_from: v })}
              />
              <Toggle
                label="Gate transaccional autorizado (Fase 2)"
                hint="Permanece desactivado hasta aprobación de Gate 01."
                checked={policy.transactional_gate_authorized}
                onChange={() => undefined}
                disabled
              />
            </div>
            <p className="text-[11px] text-slate-500 mt-2">
              Versión {policy.version} · Última modificación: {policy.last_modified_by ?? '—'}{' '}
              {policy.last_modified_at ? new Date(policy.last_modified_at).toLocaleString('es-GT') : ''}
            </p>
          </Section>

          <Section title="Tecnologías (catálogo fijo)">
            <div className="space-y-2">
              {policy.technologies.map((t) => (
                <Toggle
                  key={t.technology_id}
                  label={t.label}
                  checked={t.enabled}
                  onChange={() => toggleTech(t.technology_id)}
                />
              ))}
            </div>
            <p className="text-[11px] text-slate-500 mt-2">
              No se pueden añadir IPTV, STB, DTH ni otras tecnologías desde administración.
            </p>
          </Section>

          <Section title="Operaciones (preparación Fase 2)">
            <div className="space-y-2">
              {policy.operations.map((o) => (
                <Toggle
                  key={o.operation_code}
                  label={o.label}
                  hint={
                    o.operation_code.startsWith('GATE:INITIAL')
                      ? 'Controla salida Diagnóstico → Reacondicionado / Reparación cuando el gate transaccional está activo.'
                      : undefined
                  }
                  checked={o.block_when_mandatory}
                  onChange={() => toggleOp(o.operation_code)}
                  disabled={!policy.general_obligation_enabled}
                />
              ))}
            </div>
          </Section>

          <Section title="Motivo del cambio">
            <textarea
              className="w-full min-h-[72px] rounded-lg border border-slate-200 px-3 py-2 text-sm"
              placeholder="Motivo obligatorio para auditoría…"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <Button type="button" className="mt-3 gap-2" disabled={saving} onClick={() => void handleSave()}>
              <Save className="w-4 h-4" />
              Guardar nueva versión
            </Button>
          </Section>

          <Section title="Historial">
            <ul className="space-y-2 text-[12px] max-h-64 overflow-y-auto">
              {audit.length === 0 ? (
                <li className="text-slate-500">Sin registros (migración 294 no aplicada en este entorno).</li>
              ) : (
                audit.map((row) => (
                  <li key={row.id} className="border border-slate-100 rounded-lg px-3 py-2">
                    <div className="font-black">v{row.version} · {row.action}</div>
                    <div className="text-slate-600">{row.change_reason}</div>
                    <div className="text-slate-400">
                      {row.actor_name ?? '—'} · {new Date(row.created_at).toLocaleString('es-GT')}
                    </div>
                  </li>
                ))
              )}
            </ul>
          </Section>
        </div>
      ) : null}
    </ModulePage>
  );
}

function FlowBar() {
  return (
    <div className="mb-6 flex flex-wrap items-center gap-2 text-xs font-bold">
      <Link href="/configuracion" className="text-amber-700 hover:underline">
        Configuración
      </Link>
      <span className="text-slate-400">/</span>
      <span className="text-slate-700">Políticas operativas</span>
      <span className="text-slate-400">/</span>
      <span className="flex items-center gap-1 text-slate-900 uppercase">
        <FlaskConical className="w-3.5 h-3.5" /> Certificación de laboratorio
      </span>
    </div>
  );
}

function StatusBanner({ policy }: { policy: LabGatePolicyDto }) {
  const enforcement =
    !policy.general_obligation_enabled
      ? 'Informativo (obligatoriedad desactivada)'
      : policy.enforcement_mode === 'mandatory'
        ? 'Obligatorio configurado — bloqueo productivo aún inactivo sin Gate 01'
        : 'Informativo con obligatoriedad administrativa';
  return (
    <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-bold text-amber-900">
      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
      <div>
        <Badge variant="yellow" className="mr-2 uppercase">
          Fase 1.4
        </Badge>
        Estado: {enforcement}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-sm font-black uppercase tracking-wide text-slate-800 mb-3">{title}</h2>
      {children}
    </section>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className={`flex items-center justify-between gap-3 rounded-lg border border-slate-100 px-3 py-2 ${disabled ? 'opacity-50' : ''}`}>
      <span>
        <span className="text-[13px] font-bold text-slate-800 block">{label}</span>
        {hint ? <span className="text-[11px] text-slate-500">{hint}</span> : null}
      </span>
      <input
        type="checkbox"
        className="h-5 w-5 accent-emerald-600"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

function DateField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="text-[11px] font-black uppercase text-slate-500">{label}</label>
      <input
        type="date"
        min="2026-11-29"
        className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}