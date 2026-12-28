'use client';

/** Banner opcional cuando el perfil apunta a Supabase remoto en entorno local. */
export function ProdLocalBanner() {
  const profile = process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE;
  if (profile !== 'prod-local') return null;
  return (
    <div
      className="sticky top-0 z-[9998] w-full bg-amber-700 px-3 py-1 text-center text-[11px] font-black uppercase tracking-widest text-white shadow"
      role="status"
    >
      Local contra datos productivos · precaución
    </div>
  );
}