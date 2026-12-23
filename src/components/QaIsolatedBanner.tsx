'use client';

export function QaIsolatedBanner() {
  const profile = process.env.NEXT_PUBLIC_TC_ERP_RUNTIME_PROFILE;
  if (profile === 'isolated-qa') {
    return (
      <div
        className="sticky top-0 z-[9999] w-full bg-violet-700 px-3 py-1 text-center text-[11px] font-black uppercase tracking-widest text-white shadow"
        role="status"
      >
        QA aislado · Supabase 127.0.0.1:54331 · sin datos productivos
      </div>
    );
  }
  if (profile === 'isolated-cac-qa') {
    return (
      <div
        className="sticky top-0 z-[9999] w-full bg-emerald-800 px-3 py-1 text-center text-[11px] font-black uppercase tracking-widest text-white shadow"
        role="status"
      >
        RC1 CAC aislado · Supabase 127.0.0.1:54431 · puerto :3002
      </div>
    );
  }
  return null;
}