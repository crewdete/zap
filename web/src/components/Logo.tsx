const PRODUCT_NAME = 'Zap Pro Connect'; // product name: never translated

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="logo">
      <svg className="logo__mark" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
        <rect width="64" height="64" rx="14" fill="#1C1C1A" />
        <path d="M36 8 16 36h14l-4 20 22-30H34l2-18z" fill="#EA580C" />
      </svg>
      <span className={compact ? 'logo__text logo__text--compact' : 'logo__text'}>
        {PRODUCT_NAME}
      </span>
    </span>
  );
}
