'use client';

import React, { useState } from 'react';

interface UserAvatarProps {
  name: string;
  avatar: string;
  photoUrl?: string;
  sizeClass?: string;
  roundedClass?: string;
  fallbackClass?: string;
  imgClassName?: string;
}

/**
 * Renders a user's uploaded profile photo with automatic initials fallback when missing or broken.
 */
export default function UserAvatar({
  name,
  avatar,
  photoUrl,
  sizeClass = 'w-9 h-9 text-xs',
  roundedClass = 'rounded-full',
  fallbackClass = 'bg-[#0B1B3D] text-white',
  imgClassName = 'border border-slate-200/80 bg-white',
}: UserAvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  if (photoUrl && failedUrl !== photoUrl) {
    return (
      <img
        src={photoUrl}
        alt={name}
        onError={() => setFailedUrl(photoUrl)}
        className={`${sizeClass} ${roundedClass} object-cover shrink-0 ${imgClassName}`}
      />
    );
  }

  return (
    <span
      className={`${sizeClass} ${roundedClass} ${fallbackClass} inline-flex items-center justify-center font-bold shrink-0`}
    >
      {avatar}
    </span>
  );
}
