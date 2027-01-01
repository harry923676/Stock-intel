import React, { useState } from 'react';

interface BrandLogoProps {
  size?: 'sm' | 'md';
  className?: string;
}

const SIZE_CLASSES: Record<'sm' | 'md', string> = {
  sm: 'w-7 h-7 rounded-[8px]',
  md: 'w-8 h-8 rounded-[9px]',
};

export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 'md', className = '' }) => {
  const [failed, setFailed] = useState(false);
  const frameClass = SIZE_CLASSES[size];

  if (failed) {
    return (
      <span
        aria-hidden="true"
        className={`${frameClass} shrink-0 inline-flex items-center justify-center bg-[#0d0a12] ring-1 ring-[var(--e6-key-rim)] shadow-[0_1px_2px_rgba(7,4,11,0.35)] ${className}`}
      >
        <svg viewBox="0 0 24 24" className="w-4/6 h-4/6" fill="none">
          <path
            d="M4 17L9.5 11.5L13 15L19 9"
            stroke="#ca93ff"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M15 9H19V13"
            stroke="#e2bfff"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M11 4L12.1 6.4L14.5 7.5L12.1 8.6L11 11L9.9 8.6L7.5 7.5L9.9 6.4L11 4Z"
            fill="#ca93ff"
          />
        </svg>
      </span>
    );
  }

  return (
    <span
      className={`${frameClass} shrink-0 relative inline-flex overflow-hidden bg-[#0d0a12] ring-1 ring-white/15 shadow-[0_1px_3px_rgba(7,4,11,0.38)] transition-transform duration-150 ease-[var(--ease-spring)] group-hover:scale-[1.03] motion-reduce:transform-none ${className}`}
    >
      <img
        src="/brand-logo-192.png"
        alt="StockIntel AI logo"
        width={size === 'md' ? 32 : 28}
        height={size === 'md' ? 32 : 28}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-cover select-none"
        draggable={false}
      />
    </span>
  );
};
