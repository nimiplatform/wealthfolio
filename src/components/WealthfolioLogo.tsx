export function WealthfolioLogo({ compact = false }: { readonly compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 select-none">
      <div
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
        style={{ backgroundColor: 'var(--wf-primary)', color: 'var(--wf-primary-fg)' }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none">
          <path
            d="M4 16.5L9.2 10.5L13.5 13.8L20 6.5"
            stroke="var(--wf-gain)"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M15.8 6.5H20V10.7"
            stroke="var(--wf-gain)"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="9.2" cy="10.5" r="1.6" fill="var(--wf-gold)" />
          <circle cx="13.5" cy="13.8" r="1.6" fill="var(--wf-gold)" />
        </svg>
      </div>
      {!compact && (
        <div className="leading-tight">
          <div className="text-[15px] font-semibold tracking-tight" style={{ color: 'var(--wf-fg)' }}>
            Wealthfolio
          </div>
          <div className="text-[11px]" style={{ color: 'var(--wf-muted)' }}>
            Private Portfolio
          </div>
        </div>
      )}
    </div>
  );
}
