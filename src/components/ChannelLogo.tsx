import { memo, useState, useEffect } from 'react';

interface ChannelLogoProps {
  name: string;
  src?: string;
  disabled?: boolean;
  active?: boolean;
}

function getInitials(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
  if (!clean) return 'TV';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return parts[0].slice(0, 2).toUpperCase();
}

export const ChannelLogo = memo(function ChannelLogo({
  name,
  src,
  disabled,
  active,
}: ChannelLogoProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const showImage = Boolean(src && !disabled && !failed);

  return (
    <div
      className={`h-10 w-10 shrink-0 rounded-lg flex items-center justify-center overflow-hidden border ${
        active
          ? 'bg-[#e31937]/15 border-[#e31937]/40 text-white'
          : 'bg-[#181b21] border-[#232730] text-[#9ca3af]'
      }`}
    >
      {showImage ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-full w-full object-contain p-1"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="font-mono text-[11px] font-medium tracking-tight select-none">
          {getInitials(name)}
        </span>
      )}
    </div>
  );
});
