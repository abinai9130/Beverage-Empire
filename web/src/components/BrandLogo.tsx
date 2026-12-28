import React from 'react';

interface BrandLogoProps {
  size?: 'sm' | 'md';
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 'md' }) => {
  const boxClass = size === 'sm' ? 'h-8 w-8 rounded-xl' : 'h-8 w-8 rounded-xl sm:h-9 sm:w-9';
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center ${boxClass} bg-gradient-to-br from-[#CE8B56] via-caramel to-[#9C5E31] text-espresso shadow-[0_4px_14px_rgba(184,117,68,0.34)] ring-1 ring-white/15`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 32 32" className="h-[22px] w-[22px]" fill="none">
        {/* Imperial crown crest above steam */}
        <path
          d="M9.5 11.2 11.5 7l4.5 2.7L20.5 7l2 4.2"
          stroke="#2C1810"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Cup body */}
        <path
          d="M7 14h14.5v5.8a6.2 6.2 0 0 1-6.2 6.2H13.2A6.2 6.2 0 0 1 7 19.8V14Z"
          fill="#2C1810"
        />
        {/* Handle */}
        <path
          d="M21.5 15.6h1.6a3 3 0 0 1 0 6h-1.6"
          stroke="#2C1810"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        {/* Coffee bean crest highlight */}
        <ellipse cx="14.2" cy="19.6" rx="2.1" ry="2.8" transform="rotate(-22 14.2 19.6)" fill="#FAF7F2" fillOpacity="0.92" />
        <path d="M13.3 17.5c1.1 1.3.9 2.7 1.7 4" stroke="#B87544" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    </span>
  );
};
