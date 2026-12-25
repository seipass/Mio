import React from 'react';

interface MioLogoProps {
  size?: number;
  withWordmark?: boolean;
  subtitle?: string;
  className?: string;
}

export const MioLogo: React.FC<MioLogoProps> = ({
  size = 32,
  withWordmark = false,
  subtitle,
  className = '',
}) => {
  return (
    <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 128 128"
        fill="none"
        className="shrink-0"
        aria-hidden="true"
      >
        <rect
          x="6"
          y="6"
          width="116"
          height="116"
          rx="28"
          style={{ fill: 'var(--mio-ink)' }}
        />
        <path
          d="M33 88V55a15.5 15.5 0 0 1 31 0v17M64 55a15.5 15.5 0 0 1 31 0v33"
          style={{ stroke: 'var(--mio-ink-foreground)' }}
          strokeWidth="10.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="64" cy="89" r="5.5" style={{ fill: 'var(--mio-accent)' }} />
      </svg>
      {withWordmark && (
        <div className="flex flex-col leading-none">
          <span className="text-[16px] font-semibold tracking-[-0.025em] text-[var(--mio-text)]">
            Mio
          </span>
          {subtitle && (
            <span className="mt-1 text-[12px] font-medium text-[var(--mio-text-muted)]">
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
