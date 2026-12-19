export default function ProtectedLoading() {
  return (
    <section
      aria-busy="true"
      aria-label="Cargando contenido"
      className="space-y-4 bg-[#F7F5F2]"
    >
      {/* Cabecera */}
      <div className="rounded-3xl border border-stone-200/70 bg-white/90 p-5 shadow-xs">
        <div className="flex items-center gap-3.5">
          <div className="h-12 w-12 shrink-0 animate-pulse rounded-2xl bg-stone-200/80" />
          <div className="flex-1 space-y-2">
            <div className="h-3 w-24 animate-pulse rounded-full bg-stone-200/80" />
            <div className="h-6 w-40 animate-pulse rounded-lg bg-stone-200/80" />
          </div>
        </div>
        <div className="mt-4 h-12 w-full animate-pulse rounded-2xl bg-stone-100" />
      </div>

      {/* Tarjeta principal */}
      <div className="space-y-3 rounded-3xl border border-stone-200/70 bg-white/90 p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <div className="h-4 w-32 animate-pulse rounded-md bg-stone-200/80" />
          <div className="h-4 w-20 animate-pulse rounded-md bg-stone-100" />
        </div>
        <div className="h-14 w-full animate-pulse rounded-2xl bg-stone-100" />
        <div className="h-14 w-full animate-pulse rounded-2xl bg-stone-100" />
      </div>

      {/* Tarjeta secundaria */}
      <div className="space-y-3 rounded-3xl border border-stone-200/70 bg-white/90 p-5 shadow-xs">
        <div className="h-4 w-36 animate-pulse rounded-md bg-stone-200/80" />
        <div className="h-10 w-28 animate-pulse rounded-lg bg-stone-200/80" />
        <div className="h-2.5 w-full animate-pulse rounded-full bg-stone-100" />
      </div>
    </section>
  );
}
