'use client';

import Link from 'next/link';
import { ModulePage } from '@/components/module-page';
import { Button } from '@/components/ui';
import { GestionTarimasPanel } from '@/modules/despacho/pallet/ui/GestionTarimasPanel';
import { Plus } from 'lucide-react';

/** Ruta profunda; misma vista que pestaña en /despacho?tab=gestion_tarimas */
export default function TarimasDashboardPage() {
  return (
    <ModulePage
      title="Gestión de tarimas"
      subtitle="Misma vista integrada en Despacho — rutas /despacho/tarimas/* para crear, lista e historial."
      category="Despacho"
      actions={
        <Link href="/despacho/tarimas/crear">
          <Button variant="primary" leftIcon={<Plus className="w-4 h-4" />}>
            Crear tarima
          </Button>
        </Link>
      }
    >
      <GestionTarimasPanel />
    </ModulePage>
  );
}