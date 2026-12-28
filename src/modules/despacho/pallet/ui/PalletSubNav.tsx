'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { erpTab } from '@/lib/design/tokens';
import { LayoutDashboard, Plus, Layers, History } from 'lucide-react';

type PalletNavLink = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  exact?: boolean;
};

const links: PalletNavLink[] = [
  { href: '/despacho/tarimas', label: 'Dashboard', icon: LayoutDashboard, exact: true },
  { href: '/despacho/tarimas/crear', label: 'Crear tarima', icon: Plus },
  { href: '/despacho/tarimas/lista', label: 'Tarimas', icon: Layers },
  { href: '/despacho/tarimas/historial', label: 'Historial', icon: History },
];

export function PalletSubNav() {
  const pathname = usePathname();
  return (
    <nav className={`${erpTab.list} w-fit flex-wrap`} aria-label="Gestión de tarimas">
      {links.map(({ href, label, icon: Icon, exact }) => {
        const active = exact ? pathname === href : pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            className={[
              erpTab.trigger,
              'px-5 py-2 text-sm normal-case tracking-normal flex items-center gap-2',
              active ? erpTab.triggerActive : erpTab.triggerInactive,
            ].join(' ')}
          >
            <Icon className="w-4 h-4" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}