export default function LoadingPage() {
  return (
    <div role="status" aria-label="Memuat halaman" className="space-y-6 py-2">
      <span className="sr-only">Memuat data DapurJaga...</span>
      <div className="space-y-2 px-1 pb-2">
        <div className="h-3.5 w-40 animate-pulse rounded-full bg-grouped" />
        <div className="h-8 w-64 animate-pulse rounded-xl bg-grouped" />
      </div>

      <div className="space-y-4">
        <div className="apple-platter h-32 animate-pulse" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="apple-platter h-24 animate-pulse" />
          <div className="apple-platter h-24 animate-pulse" />
          <div className="apple-platter h-24 animate-pulse" />
        </div>
        <div className="apple-platter h-48 animate-pulse" />
      </div>
    </div>
  );
}
