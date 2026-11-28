import React from 'react';

interface PartnerPairAvatarProps {
  userName?: string;
  partnerName: string;
  partnerOnline?: boolean;
  size?: 'sm' | 'md';
}

function initialFor(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  return trimmed.slice(0, 1).toUpperCase();
}

export const PartnerPairAvatar: React.FC<PartnerPairAvatarProps> = ({
  userName = 'You',
  partnerName,
  partnerOnline = false,
  size = 'md',
}) => {
  const dim = size === 'sm' ? 'h-9 w-9 text-xs' : 'h-11 w-11 text-sm';
  const overlap = size === 'sm' ? '-ml-2.5' : '-ml-3';

  return (
    <div className="inline-flex shrink-0 items-center" aria-hidden="true">
      <span
        className={`flex ${dim} items-center justify-center rounded-full border-2 border-[#FAF9F7] bg-[#F3F0EC] font-display font-semibold text-[#161413] dark:border-[#121216] dark:bg-[#1F1F26] dark:text-[#F5F5F7]`}
      >
        {initialFor(userName)}
      </span>
      <span
        className={`${overlap} flex ${dim} items-center justify-center rounded-full border-2 border-[#FAF9F7] font-display font-semibold transition-colors dark:border-[#121216] ${
          partnerOnline
            ? 'bg-[#B83B52] text-white dark:bg-[#F4607E] dark:text-[#09090B]'
            : 'bg-[#161413] text-[#FAF9F7] dark:bg-[#F5F5F7] dark:text-[#09090B]'
        }`}
      >
        {initialFor(partnerName)}
      </span>
    </div>
  );
};
