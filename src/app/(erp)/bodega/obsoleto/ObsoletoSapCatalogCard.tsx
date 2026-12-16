'use client';

import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileSpreadsheet, UploadCloud } from 'lucide-react';
import { Button, Card, notify } from '@/components/ui';
import { apiFetch, readApiJson } from '@/lib/http/apiFetch';
import { SAP_OBSOLETE_CATALOG_MAX_MB } from '@/lib/sap/sapObsoletoCatalogLimits';

type CatalogStats = {
  catalog_serials: number;
  g985_serials: number;
  last_upload: {
    file_name: string;
    unique_serials: number;
    uploaded_at: string;
  } | null;
};

async function loadStats(): Promise<CatalogStats> {
  const res = await apiFetch('/api/v1/warehouse/obsolete-sap-catalog');
  const body = await readApiJson<{ stats: CatalogStats }>(res);
  return body.stats;
}

export function ObsoletoSapCatalogCard() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const queryClient = useQueryClient();

  const statsQuery = useQuery({
    queryKey: ['obsolete-sap-catalog-stats'],
    queryFn: loadStats,
  });

  const uploadMutation = useMutation({
    mutationFn: async (selected: File) => {
      const form = new FormData();
      form.append('file', selected);
      const res = await apiFetch('/api/v1/warehouse/obsolete-sap-catalog', {
        method: 'POST',
        body: form,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'No se pudo subir el catálogo');
      }
      return readApiJson<{ unique_serials: number }>(res);
    },
    onSuccess: (data) => {
      notify.success('Catálogo SAP obsoleto actualizado', {
        description: `${data.unique_serials ?? 0} series listas para validar en Recepción PX Obsoletos.`,
      });
      setFile(null);
      if (inputRef.current) inputRef.current.value = '';
      void queryClient.invalidateQueries({ queryKey: ['obsolete-sap-catalog-stats'] });
    },
    onError: (e: Error) => {
      notify.error(e.message || 'Error al subir archivo');
    },
  });

  const stats = statsQuery.data;
  const ready = (stats?.catalog_serials ?? 0) > 0 || (stats?.g985_serials ?? 0) > 0;

  return (
    <Card className="mb-6 border-amber-200 bg-amber-50/50 p-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-2xl space-y-2">
          <p className="flex items-center gap-2 text-sm font-black text-amber-900">
            <FileSpreadsheet className="h-4 w-4" />
            Catálogo SAP para Recepción PX Obsoletos
          </p>
          <p className="text-sm text-amber-900/80 leading-relaxed">
            No necesita volver a subir el G985 completo (~147 MB) en Validación SAP. Cargue aquí una lista
            reducida (Excel/CSV con columna <strong>Número de serie</strong> o <strong>Serie</strong>).
            Reemplaza el catálogo obsoleto anterior y habilita el pistoleo en PX Obsoletos.
          </p>
          <p className="text-xs text-amber-800/70">
            Límite: {SAP_OBSOLETE_CATALOG_MAX_MB} MB por archivo. Validación activa:{' '}
            {ready ? (
              <span className="font-bold text-emerald-800">
                sí ({stats?.catalog_serials ?? 0} obsoleto + {stats?.g985_serials ?? 0} G985 snapshot)
              </span>
            ) : (
              <span className="font-bold text-rose-700">no — suba un archivo o finalice carga G985</span>
            )}
          </p>
          {stats?.last_upload && (
            <p className="text-xs text-slate-600">
              Última carga: {stats.last_upload.file_name} · {stats.last_upload.unique_serials} series ·{' '}
              {new Date(stats.last_upload.uploaded_at).toLocaleString('es-GT')}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            ref={inputRef}
            type="file"
            accept=".csv,.xlsx,.xls"
            className="max-w-xs text-sm"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <Button
            variant="primary"
            disabled={!file || uploadMutation.isPending}
            onClick={() => file && uploadMutation.mutate(file)}
          >
            <UploadCloud className="h-4 w-4" />
            {uploadMutation.isPending ? 'Subiendo…' : 'Subir catálogo'}
          </Button>
        </div>
      </div>
    </Card>
  );
}