export default function LoadingPage() {
  return (
    <div role="status" aria-label="Memuat halaman" className="space-y-6 py-2">
      <span className="sr-only">Memuat data DapurJaga...</span>
      <div className="space-y-2 border-b border-border pb-6">
        <div className="h-3.5 w-40 animate-pulse rounded-full bg-grouped" />
        <div className="h-8 w-64 animate-pulse rounded-xl bg-grouped" />
      </div>

      <div className="space-y-4">
        <div className="h-28 animate-pulse rounded-2xl bg-grouped" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="h-20 animate-pulse rounded-2xl bg-grouped" />
          <div className="h-20 animate-pulse rounded-2xl bg-grouped" />
          <div className="h-20 animate-pulse rounded-2xl bg-grouped" />
        </div>
        <div className="h-44 animate-pulse rounded-2xl bg-grouped" />
      </div>
    </div>
  );
}
