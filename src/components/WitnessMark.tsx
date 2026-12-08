// The Witness "W" mark. Logo green is reserved for the mark; on brand-green
// surfaces it is drawn in off-white (pass a text colour class).
export function WitnessMark({ className = "h-6 w-6 text-[#0E9E69]" }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 90" className={className} fill="currentColor" aria-hidden="true">
      <path d="M22.85 88.28L0.00 65.09C2.68 62.46 6.98 62.49 9.62 65.16L20.44 76.14C22.16 77.88 25.10 77.30 26.02 75.03L40.55 39.28C41.43 37.12 44.17 36.47 45.93 38.00L65.01 54.58C66.75 56.10 69.46 55.48 70.37 53.36L91.07 5.05C92.55 1.60 96.55 0.00 100.00 1.48L72.95 64.61C72.04 66.73 69.33 67.35 67.59 65.84L48.65 49.38C46.89 47.85 44.15 48.50 43.27 50.66L28.43 87.17C27.51 89.44 24.57 90.02 22.85 88.28Z" />
    </svg>
  );
}
