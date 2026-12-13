// While a tab loads: a calm block with a soft light sweeping across it (one look for every tab).
export default function Loading({ tall = false }: { tall?: boolean }) {
  return <div role="status" aria-busy="true" aria-label="Loading" className={`mbm-shimmer rounded-card bg-surface/70 ${tall ? "h-96" : "h-64"}`} />;
}
