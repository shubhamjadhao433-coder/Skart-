import { useState } from 'react';

interface ProductArtworkProps {
  type?: 'photo' | 'artwork';
  src?: string;
  artworkKey?: string;
  alt: string;
  cropClass?: string;
  className?: string;
}

/**
 * Renders studio product photography with graceful fallback OR crisp, cohesive
 * studio-lit vector product compositions for catalog items beyond the 6-image batch cap.
 * Zero broken external image frames are ever rendered.
 */
export function ProductArtwork({
  type = 'photo',
  src,
  artworkKey,
  alt,
  cropClass = 'object-center',
  className = '',
}: ProductArtworkProps) {
  const [imgError, setImgError] = useState(false);

  if (type === 'photo' && src && !imgError) {
    return (
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className={`h-full w-full object-cover transition-transform duration-300 ease-out ${cropClass} ${className}`}
      />
    );
  }

  return (
    <div
      role="img"
      aria-label={alt}
      className={`relative flex h-full w-full items-center justify-center overflow-hidden bg-gradient-to-b from-[#ECEEF2] to-[#E2E5EC] ${className}`}
    >
      <StudioVector keyName={artworkKey || 'default'} />
    </div>
  );
}

function StudioVector({ keyName }: { keyName: string }) {
  switch (keyName) {
    case 'smartwatch':
    case 'smartwatch-band':
      return (
        <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
          <ellipse cx="160" cy="202" rx="68" ry="11" fill="#111827" fillOpacity="0.12" />
          <rect x="86" y="182" width="148" height="22" rx="4" fill="#D5D9E2" />
          <rect x="136" y="26" width="48" height="58" rx="14" fill="#1F2937" />
          <rect x="136" y="148" width="48" height="46" rx="14" fill="#1F2937" />
          <rect x="121" y="68" width="78" height="94" rx="22" fill="#111827" />
          <rect x="199" y="99" width="7" height="22" rx="3" fill="#6B7280" />
          <rect x="128" y="75" width="64" height="80" rx="16" fill="#0F172A" />
          <circle cx="160" cy="115" r="22" fill="none" stroke="#7C3AED" strokeWidth="4" strokeDasharray="102 38" />
          <circle cx="160" cy="115" r="14" fill="none" stroke="#F97316" strokeWidth="3.5" strokeDasharray="58 32" />
          <text x="160" y="119" textAnchor="middle" fill="#FFFFFF" fontSize="11" fontWeight="600" fontFamily="Inter, sans-serif">
            10:24
          </text>
        </svg>
      );
    case 'desk-charger':
      return (
        <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
          <ellipse cx="160" cy="196" rx="92" ry="12" fill="#111827" fillOpacity="0.12" />
          <rect x="78" y="170" width="164" height="18" rx="8" fill="#1F2937" />
          <rect x="92" y="164" width="136" height="8" rx="4" fill="#374151" />
          <path d="M128 164 L144 68 L176 68 L168 164 Z" fill="#111827" />
          <circle cx="159" cy="86" r="29" fill="#1F2937" stroke="#6B7280" strokeWidth="2" />
          <circle cx="159" cy="86" r="16" fill="none" stroke="#7C3AED" strokeWidth="2.5" strokeOpacity="0.85" />
          <rect x="186" y="112" width="42" height="14" rx="7" fill="#374151" />
          <circle cx="207" cy="119" r="12" fill="#F3F4F6" stroke="#9CA3AF" strokeWidth="2" />
          <rect x="104" y="161" width="18" height="3" rx="1.5" fill="#F97316" />
        </svg>
      );
    case 'bomber-jacket':
    case 'overshirt-fit':
      return (
        <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
          <ellipse cx="160" cy="206" rx="74" ry="10" fill="#111827" fillOpacity="0.1" />
          <path d="M114 48 L84 72 L56 156 L84 166 L108 104 L108 192 L212 192 L212 104 L236 166 L264 156 L236 72 L206 48 L182 40 L138 40 Z" fill="#1F2937" />
          <path d="M138 40 C145 58 175 58 182 40" fill="none" stroke="#4B5563" strokeWidth="7" strokeLinecap="round" />
          <line x1="160" y1="54" x2="160" y2="192" stroke="#9CA3AF" strokeWidth="2" strokeDasharray="3 2" />
          <rect x="108" y="182" width="104" height="11" rx="3" fill="#111827" />
          <rect x="122" y="138" width="22" height="3" rx="1.5" fill="#7C3AED" />
          <rect x="176" y="138" width="22" height="3" rx="1.5" fill="#7C3AED" />
        </svg>
      );
    case 'knit-sweater':
      return (
        <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
          <ellipse cx="160" cy="204" rx="72" ry="10" fill="#111827" fillOpacity="0.09" />
          <path d="M118 46 L86 68 L62 162 L92 170 L110 108 L110 190 L210 190 L210 108 L228 170 L258 162 L234 68 L202 46 L180 42 C170 60 150 60 140 42 Z" fill="#9CA3AF" />
          <path d="M140 42 C150 60 170 60 180 42" fill="none" stroke="#6B7280" strokeWidth="9" strokeLinecap="round" />
          <rect x="110" y="178" width="100" height="12" rx="2" fill="#6B7280" />
          <path d="M128 84 H192 M128 104 H192 M128 124 H192 M128 144 H192" stroke="#E5E7EB" strokeWidth="1.5" strokeOpacity="0.6" />
        </svg>
      );
    case 'recovery-slide':
    case 'sneaker-sole':
      return (
        <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
          <ellipse cx="162" cy="186" rx="94" ry="13" fill="#111827" fillOpacity="0.12" />
          <path d="M62 152 C68 124 102 108 148 112 L212 118 C242 122 258 138 258 156 C258 172 240 178 214 178 L98 178 C72 178 58 168 62 152 Z" fill="#1F2937" />
          <path d="M98 142 C110 104 148 92 184 96 L196 142 Z" fill="#374151" />
          <path d="M104 142 C118 116 144 108 172 112" fill="none" stroke="#7C3AED" strokeWidth="4" strokeLinecap="round" />
          <path d="M68 162 H252" stroke="#F97316" strokeWidth="3.5" strokeLinecap="round" opacity="0.85" />
        </svg>
      );
    case 'beauty-mist':
    case 'beauty-roller':
      return (
        <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
          <ellipse cx="160" cy="198" rx="82" ry="11" fill="#111827" fillOpacity="0.11" />
          <rect x="118" y="84" width="56" height="106" rx="12" fill="#92400E" fillOpacity="0.86" />
          <rect x="128" y="96" width="10" height="80" rx="5" fill="#FDE68A" fillOpacity="0.25" />
          <rect x="134" y="54" width="24" height="30" rx="3" fill="#1F2937" />
          <rect x="126" y="114" width="40" height="46" rx="2" fill="#F9FAFB" fillOpacity="0.92" />
          <rect x="134" y="128" width="24" height="3" rx="1.5" fill="#111827" />
          <rect x="134" y="137" width="18" height="2" rx="1" fill="#9CA3AF" />
          <rect x="192" y="124" width="38" height="66" rx="19" fill="#E5E7EB" stroke="#9CA3AF" strokeWidth="2" />
          <rect x="198" y="138" width="26" height="14" rx="7" fill="#A78BFA" fillOpacity="0.7" />
        </svg>
      );
    case 'ceramic-mugs':
    case 'walnut-tray':
      return (
        <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
          <ellipse cx="160" cy="198" rx="92" ry="12" fill="#111827" fillOpacity="0.11" />
          <rect x="68" y="164" width="184" height="24" rx="6" fill="#6B4F35" />
          <rect x="78" y="160" width="164" height="7" rx="3" fill="#374151" />
          <rect x="98" y="96" width="54" height="68" rx="10" fill="#E5E7EB" stroke="#9CA3AF" strokeWidth="1.5" />
          <path d="M152 112 C168 112 168 148 152 148" fill="none" stroke="#9CA3AF" strokeWidth="7" strokeLinecap="round" />
          <rect x="180" y="106" width="48" height="58" rx="10" fill="#D1D5DB" stroke="#9CA3AF" strokeWidth="1.5" />
          <path d="M228 118 C242 118 242 148 228 148" fill="none" stroke="#9CA3AF" strokeWidth="6" strokeLinecap="round" />
          <circle cx="116" cy="120" r="2" fill="#4B5563" />
          <circle cx="132" cy="140" r="1.8" fill="#4B5563" />
          <circle cx="198" cy="126" r="1.8" fill="#4B5563" />
          <circle cx="212" cy="146" r="2" fill="#4B5563" />
        </svg>
      );
    case 'toy-blocks':
      return (
        <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
          <ellipse cx="160" cy="198" rx="88" ry="12" fill="#111827" fillOpacity="0.12" />
          <rect x="86" y="138" width="54" height="54" rx="10" fill="#7C3AED" />
          <rect x="144" y="138" width="54" height="54" rx="10" fill="#D6B99B" />
          <rect x="202" y="138" width="38" height="54" rx="10" fill="#1F2937" />
          <rect x="112" y="84" width="56" height="50" rx="10" fill="#F97316" />
          <polygon points="174,134 205,74 236,134" fill="#9CA3AF" />
          <circle cx="140" cy="64" r="19" fill="#5B21B6" />
          <rect x="97" y="150" width="12" height="3" rx="1.5" fill="#FFFFFF" fillOpacity="0.45" />
          <rect x="123" y="96" width="12" height="3" rx="1.5" fill="#FFFFFF" fillOpacity="0.45" />
        </svg>
      );
    case 'toy-robot':
      return (
        <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
          <ellipse cx="160" cy="200" rx="70" ry="11" fill="#111827" fillOpacity="0.12" />
          <rect x="126" y="164" width="22" height="30" rx="6" fill="#374151" />
          <rect x="172" y="164" width="22" height="30" rx="6" fill="#374151" />
          <rect x="114" y="102" width="92" height="66" rx="16" fill="#F97316" />
          <rect x="128" y="118" width="64" height="30" rx="8" fill="#111827" />
          <rect x="136" y="126" width="48" height="14" rx="3" fill="#7C3AED" fillOpacity="0.85" />
          <rect x="128" y="54" width="64" height="42" rx="12" fill="#1F2937" />
          <circle cx="146" cy="75" r="6" fill="#FFFFFF" />
          <circle cx="174" cy="75" r="6" fill="#FFFFFF" />
          <line x1="160" y1="54" x2="160" y2="34" stroke="#6B7280" strokeWidth="4" strokeLinecap="round" />
          <circle cx="160" cy="30" r="6" fill="#7C3AED" />
          <rect x="92" y="114" width="18" height="44" rx="9" fill="#9CA3AF" />
          <rect x="210" y="114" width="18" height="44" rx="9" fill="#9CA3AF" />
        </svg>
      );
    case 'toy-puzzle':
      return (
        <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
          <ellipse cx="160" cy="198" rx="86" ry="11" fill="#111827" fillOpacity="0.11" />
          <path d="M84 192 A76 76 0 0 1 236 192 L208 192 A48 48 0 0 0 112 192 Z" fill="#1F2937" />
          <path d="M114 192 A46 46 0 0 1 206 192 L182 192 A22 22 0 0 0 138 192 Z" fill="#7C3AED" />
          <path d="M138 192 A22 22 0 0 1 182 192 Z" fill="#F97316" />
          <circle cx="160" cy="86" r="20" fill="#D6B99B" />
        </svg>
      );
    case 'lifestyle-tumbler':
      return (
        <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
          <ellipse cx="160" cy="200" rx="58" ry="10" fill="#111827" fillOpacity="0.12" />
          <rect x="116" y="64" width="88" height="14" rx="4" fill="#B48A60" />
          <path d="M122 78 H198 L188 192 H132 Z" fill="#F9FAFB" stroke="#D1D5DB" strokeWidth="1.5" />
          <rect x="122" y="114" width="76" height="36" rx="5" fill="#7C3AED" fillOpacity="0.88" />
          <circle cx="142" cy="96" r="2" fill="#374151" />
          <circle cx="166" cy="92" r="1.8" fill="#374151" />
          <circle cx="178" cy="102" r="2" fill="#374151" />
          <circle cx="146" cy="168" r="2" fill="#374151" />
          <circle cx="172" cy="176" r="1.8" fill="#374151" />
        </svg>
      );
    case 'lifestyle-tote':
      return (
        <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
          <ellipse cx="160" cy="204" rx="76" ry="10" fill="#111827" fillOpacity="0.12" />
          <path d="M126 92 C126 42 194 42 194 92" fill="none" stroke="#111827" strokeWidth="10" strokeLinecap="round" />
          <path d="M92 92 H228 L216 196 H104 Z" fill="#374151" />
          <rect x="122" y="128" width="76" height="44" rx="4" fill="#1F2937" />
          <rect x="122" y="128" width="76" height="4" fill="#F97316" />
        </svg>
      );
    case 'lifestyle-clock':
      return (
        <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
          <ellipse cx="160" cy="198" rx="64" ry="10" fill="#111827" fillOpacity="0.13" />
          <rect x="134" y="182" width="52" height="10" rx="5" fill="#1F2937" />
          <circle cx="160" cy="118" r="68" fill="#111827" />
          <circle cx="160" cy="118" r="58" fill="#F9FAFB" />
          <line x1="160" y1="70" x2="160" y2="80" stroke="#111827" strokeWidth="3" strokeLinecap="round" />
          <line x1="160" y1="156" x2="160" y2="166" stroke="#111827" strokeWidth="3" strokeLinecap="round" />
          <line x1="112" y1="118" x2="122" y2="118" stroke="#111827" strokeWidth="3" strokeLinecap="round" />
          <line x1="198" y1="118" x2="208" y2="118" stroke="#111827" strokeWidth="3" strokeLinecap="round" />
          <line x1="160" y1="118" x2="160" y2="88" stroke="#111827" strokeWidth="4" strokeLinecap="round" />
          <line x1="160" y1="118" x2="188" y2="118" stroke="#111827" strokeWidth="3.5" strokeLinecap="round" />
          <line x1="160" y1="118" x2="138" y2="146" stroke="#F97316" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="160" cy="118" r="4.5" fill="#7C3AED" />
        </svg>
      );
    case 'headphones-detail':
    default:
      return (
        <svg viewBox="0 0 320 240" className="h-full w-full" aria-hidden="true">
          <ellipse cx="160" cy="196" rx="76" ry="10" fill="#111827" fillOpacity="0.1" />
          <path d="M98 134 C98 54 222 54 222 134" fill="none" stroke="#111827" strokeWidth="14" strokeLinecap="round" />
          <rect x="86" y="122" width="30" height="58" rx="14" fill="#1F2937" />
          <rect x="204" y="122" width="30" height="58" rx="14" fill="#1F2937" />
          <rect x="108" y="130" width="8" height="42" rx="4" fill="#7C3AED" />
          <rect x="204" y="130" width="8" height="42" rx="4" fill="#7C3AED" />
        </svg>
      );
  }
}
