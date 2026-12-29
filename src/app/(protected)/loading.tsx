export default function ProtectedLoading() {
  return (
    <section
      aria-busy="true"
      aria-label="Cargando contenido"
      className="space-y-5 bg-surface"
    >
      <div className="rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs">
        <div className="h-3 w-36 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
        <div className="mt-2 h-7 w-48 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
        <div className="mt-2 h-3 w-64 animate-pulse rounded bg-slate-100 dark:bg-slate-800/70" />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div key={idx} className="rounded-xl border border-border-subtle bg-surface-card p-4 shadow-xs">
            <div className="h-3 w-20 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
            <div className="mt-3 h-7 w-16 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-3 rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs lg:col-span-7">
          <div className="h-4 w-40 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-14 w-full animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/70" />
          <div className="h-14 w-full animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/70" />
        </div>
        <div className="space-y-3 rounded-xl border border-border-subtle bg-surface-card p-5 shadow-xs lg:col-span-5">
          <div className="h-4 w-36 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-24 w-full animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800/70" />
        </div>
      </div>
    </section>
  );
}
