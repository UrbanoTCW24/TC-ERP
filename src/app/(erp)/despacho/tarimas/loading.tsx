export default function TarimasLoading() {
  return (
    <div className="mx-auto max-w-[1400px] px-4 py-8 animate-pulse space-y-4">
      <div className="h-8 w-64 rounded-lg bg-[var(--surface-hover)]" />
      <div className="h-4 w-96 rounded bg-[var(--surface-hover)]" />
      <div className="flex gap-3">
        <div className="h-24 w-36 rounded-2xl bg-[var(--surface-hover)]" />
        <div className="h-24 w-36 rounded-2xl bg-[var(--surface-hover)]" />
      </div>
    </div>
  );
}