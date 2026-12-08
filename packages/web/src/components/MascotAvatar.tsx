import React, { useId } from 'react';

interface MascotAvatarProps {
  avatarKey: string;
  accentColor?: string;
  size?: number;
  working?: boolean;
  interactive?: boolean;
  className?: string;
}

interface PlushPalette {
  top: string;
  mid: string;
  bottom: string;
  belly: string;
  rim: string;
  blush: string;
  seed: number;
}

const PALETTES: Record<string, PlushPalette> = {
  pmo: {
    top: '#b8c8dc',
    mid: '#879cb6',
    bottom: '#52657d',
    belly: '#dce6f2',
    rim: '#f1f5f9',
    blush: '#f4a3b5',
    seed: 11,
  },
  idea: {
    top: '#fde68a',
    mid: '#f5b942',
    bottom: '#c97c10',
    belly: '#fef5c7',
    rim: '#fffbeb',
    blush: '#fb7185',
    seed: 22,
  },
  frontend: {
    top: '#fbcfe8',
    mid: '#f48fb8',
    bottom: '#c95686',
    belly: '#fdf2f8',
    rim: '#fff1f7',
    blush: '#fb7185',
    seed: 33,
  },
  backend: {
    top: '#a5b4fc',
    mid: '#6d7de8',
    bottom: '#3f49a8',
    belly: '#d8e0ff',
    rim: '#eef2ff',
    blush: '#fda4af',
    seed: 44,
  },
  reviewer: {
    top: '#a7f3d0',
    mid: '#45c897',
    bottom: '#13825c',
    belly: '#d9faeb',
    rim: '#ecfdf5',
    blush: '#fb923c',
    seed: 55,
  },
  tester: {
    top: '#99f6e4',
    mid: '#3ec7b8',
    bottom: '#0f7c74',
    belly: '#d4fbf4',
    rim: '#f0fdfa',
    blush: '#fda4af',
    seed: 66,
  },
  copywriter: {
    top: '#ddd6fe',
    mid: '#a68df5',
    bottom: '#6746ba',
    belly: '#f1ecfe',
    rim: '#f5f3ff',
    blush: '#f472b6',
    seed: 77,
  },
  researcher: {
    top: '#a5f3fc',
    mid: '#44c2e0',
    bottom: '#0c7c9a',
    belly: '#d8f9fe',
    rim: '#ecfeff',
    blush: '#fda4af',
    seed: 88,
  },
  checker: {
    top: '#f3e7d3',
    mid: '#d9c2a3',
    bottom: '#9f825e',
    belly: '#faf3e8',
    rim: '#fffaf0',
    blush: '#f4978e',
    seed: 99,
  },
};

export const MascotAvatar: React.FC<MascotAvatarProps> = ({
  avatarKey,
  accentColor,
  size = 44,
  working = false,
  interactive = false,
  className = '',
}) => {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const palette: PlushPalette = PALETTES[avatarKey] || {
    top: accentColor || '#93c5fd',
    mid: accentColor || '#60a5fa',
    bottom: '#334155',
    belly: '#f1f5f9',
    rim: '#ffffff',
    blush: '#fda4af',
    seed: 7,
  };

  const enableWoolFilter = size >= 24;
  const furFilterId = `cw-fur-${uid}`;
  const haloFilterId = `cw-halo-${uid}`;
  const bodyGradId = `cw-body-${uid}`;
  const bellyGradId = `cw-belly-${uid}`;

  // Overlapping puffy cloud silhouette used across the fluffy wool-felt body
  const fluffyCloudPath = `
    M 40 16
    C 47 16, 52 19, 55 23
    C 61 23, 66 28, 65 34
    C 69 38, 70 46, 66 52
    C 68 58, 63 66, 56 67
    C 52 72, 45 73, 40 72
    C 35 73, 28 72, 24 67
    C 17 66, 12 58, 14 52
    C 10 46, 11 38, 15 34
    C 14 28, 19 23, 25 23
    C 28 19, 33 16, 40 16 Z
  `;

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center select-none ${
        working ? 'cw-fluffy-working' : ''
      } ${interactive ? 'cw-fluffy-plush' : ''} ${className}`}
      style={{ width: size, height: size }}
    >
      {working && (
        <span
          aria-hidden
          className="absolute -inset-1 rounded-full opacity-45 blur-sm"
          style={{ backgroundColor: accentColor || palette.mid }}
        />
      )}
      <svg
        width={size}
        height={size}
        viewBox="0 0 80 80"
        className="relative overflow-visible"
        fill="none"
      >
        <defs>
          <radialGradient id={bodyGradId} cx="36%" cy="28%" r="74%">
            <stop offset="0%" stopColor={palette.top} />
            <stop offset="48%" stopColor={palette.mid} />
            <stop offset="100%" stopColor={palette.bottom} />
          </radialGradient>
          <radialGradient id={bellyGradId} cx="50%" cy="38%" r="65%">
            <stop offset="0%" stopColor={palette.belly} stopOpacity="0.96" />
            <stop offset="100%" stopColor={palette.mid} stopOpacity="0.22" />
          </radialGradient>
          {enableWoolFilter && (
            <>
              <filter id={furFilterId} x="-15%" y="-15%" width="130%" height="130%">
                <feTurbulence
                  type="fractalNoise"
                  baseFrequency="0.24"
                  numOctaves="3"
                  seed={palette.seed}
                  result="noise"
                />
                <feDisplacementMap
                  in="SourceGraphic"
                  in2="noise"
                  scale="3.2"
                  xChannelSelector="R"
                  yChannelSelector="G"
                />
              </filter>
              <filter id={haloFilterId} x="-22%" y="-22%" width="144%" height="144%">
                <feTurbulence
                  type="fractalNoise"
                  baseFrequency="0.32"
                  numOctaves="2"
                  seed={palette.seed + 5}
                  result="fuzz"
                />
                <feDisplacementMap
                  in="SourceGraphic"
                  in2="fuzz"
                  scale="5.5"
                  xChannelSelector="R"
                  yChannelSelector="G"
                />
              </filter>
            </>
          )}
        </defs>

        {/* Soft sunlit backlit wool halo behind creature */}
        <path
          d={fluffyCloudPath}
          fill={palette.rim}
          opacity="0.34"
          transform="translate(40 44) scale(1.06) translate(-40 -44)"
          filter={enableWoolFilter ? `url(#${haloFilterId})` : undefined}
        />

        {/* Back ears / sprouts before head fluff */}
        {avatarKey === 'copywriter' && (
          <g filter={enableWoolFilter ? `url(#${furFilterId})` : undefined}>
            <ellipse
              cx="27"
              cy="17"
              rx="6.2"
              ry="13"
              transform="rotate(-12 27 17)"
              fill={`url(#${bodyGradId})`}
            />
            <ellipse
              cx="27"
              cy="18"
              rx="3"
              ry="8"
              transform="rotate(-12 27 18)"
              fill="#fbcfe8"
              opacity="0.78"
            />
            <ellipse
              cx="53"
              cy="17"
              rx="6.2"
              ry="13"
              transform="rotate(12 53 17)"
              fill={`url(#${bodyGradId})`}
            />
            <ellipse
              cx="53"
              cy="18"
              rx="3"
              ry="8"
              transform="rotate(12 53 18)"
              fill="#fbcfe8"
              opacity="0.78"
            />
          </g>
        )}

        {(avatarKey === 'checker' || avatarKey === 'backend') && (
          <g filter={enableWoolFilter ? `url(#${furFilterId})` : undefined}>
            <circle cx="23" cy="24" r="7.5" fill={palette.mid} />
            <circle cx="23" cy="24" r="3.8" fill={palette.belly} opacity="0.7" />
            <circle cx="57" cy="24" r="7.5" fill={palette.mid} />
            <circle cx="57" cy="24" r="3.8" fill={palette.belly} opacity="0.7" />
          </g>
        )}

        {avatarKey === 'frontend' && (
          <g filter={enableWoolFilter ? `url(#${furFilterId})` : undefined}>
            <ellipse cx="18" cy="31" rx="6" ry="3.8" transform="rotate(-18 18 31)" fill={palette.mid} />
            <ellipse cx="62" cy="31" rx="6" ry="3.8" transform="rotate(18 62 31)" fill={palette.mid} />
          </g>
        )}

        {avatarKey === 'idea' && (
          <g>
            <path d="M40 19 V12" stroke="#d97706" strokeWidth="2.8" strokeLinecap="round" />
            <circle cx="40" cy="8.5" r="5.5" fill="#fef08a" stroke="#f59e0b" strokeWidth="1.2" />
            <circle cx="38.5" cy="7" r="1.6" fill="#ffffff" opacity="0.85" />
          </g>
        )}

        {/* Main fluffy wool-felt body + scalloped fur tufts + chubby nubby arms & feet */}
        <g filter={enableWoolFilter ? `url(#${furFilterId})` : undefined}>
          {/* Tiny plush arms */}
          <ellipse
            cx="15.5"
            cy="50"
            rx="5.5"
            ry="8"
            transform="rotate(24 15.5 50)"
            fill={palette.bottom}
            opacity="0.92"
          />
          <ellipse
            cx="64.5"
            cy="50"
            rx="5.5"
            ry="8"
            transform="rotate(-24 64.5 50)"
            fill={palette.bottom}
            opacity="0.92"
          />

          {/* Main fluffy cloud-tuft torso */}
          <path d={fluffyCloudPath} fill={`url(#${bodyGradId})`} />

          {/* Tiny sitting plush feet */}
          <ellipse cx="30" cy="70" rx="6.2" ry="4.5" fill={palette.bottom} />
          <ellipse cx="50" cy="70" rx="6.2" ry="4.5" fill={palette.bottom} />
        </g>

        {/* Soft plush belly patch */}
        <ellipse cx="40" cy="57" rx="14.5" ry="11.5" fill={`url(#${bellyGradId})`} />

        {/* Delicate felt wool highlight sheen & fuzzy texture specks */}
        <ellipse cx="33" cy="27" rx="9" ry="4.2" fill="#ffffff" opacity="0.22" />
        <circle cx="25" cy="52" r="0.9" fill="#ffffff" opacity="0.28" />
        <circle cx="55" cy="49" r="0.9" fill="#ffffff" opacity="0.25" />
        <circle cx="46" cy="28" r="0.8" fill="#ffffff" opacity="0.26" />

        {/* Knitted / plush hats & headphones */}
        {avatarKey === 'frontend' && (
          <g filter={enableWoolFilter ? `url(#${furFilterId})` : undefined}>
            <ellipse cx="40" cy="20" rx="19.5" ry="8" transform="rotate(-6 40 20)" fill="#334155" />
            <ellipse cx="40" cy="18.5" rx="16.5" ry="5.5" transform="rotate(-6 40 18.5)" fill="#475569" opacity="0.7" />
            <circle cx="43" cy="11.5" r="2.6" fill="#334155" />
          </g>
        )}

        {avatarKey === 'backend' && (
          <g filter={enableWoolFilter ? `url(#${furFilterId})` : undefined}>
            <path d="M20 27 C21 13, 59 13, 60 27 Z" fill="#312e81" />
            <rect x="18" y="24" width="44" height="7" rx="3.5" fill="#4338ca" />
            <line x1="25" y1="24.5" x2="25" y2="30.5" stroke="#6366f1" strokeWidth="1.2" opacity="0.55" />
            <line x1="33" y1="24.5" x2="33" y2="30.5" stroke="#6366f1" strokeWidth="1.2" opacity="0.55" />
            <line x1="41" y1="24.5" x2="41" y2="30.5" stroke="#6366f1" strokeWidth="1.2" opacity="0.55" />
            <line x1="49" y1="24.5" x2="49" y2="30.5" stroke="#6366f1" strokeWidth="1.2" opacity="0.55" />
            <circle cx="40" cy="11.5" r="6.2" fill="#a5b4fc" />
          </g>
        )}

        {avatarKey === 'researcher' && (
          <g>
            <path
              d="M15 43 C15 21, 65 21, 65 43"
              stroke="#1e293b"
              strokeWidth="4"
              strokeLinecap="round"
            />
            <rect x="11.5" y="37" width="7.5" height="14.5" rx="3.75" fill="#1e293b" />
            <rect x="61" y="37" width="7.5" height="14.5" rx="3.75" fill="#1e293b" />
            <rect x="13" y="40" width="2" height="8.5" rx="1" fill="#38bdf8" opacity="0.7" />
            <rect x="65" y="40" width="2" height="8.5" rx="1" fill="#38bdf8" opacity="0.7" />
          </g>
        )}

        {/* Glossy dark bead eyes with dual specular catchlights */}
        <circle cx="32" cy="41.5" r="3.1" fill="#0f172a" />
        <circle cx="48" cy="41.5" r="3.1" fill="#0f172a" />
        <circle cx="30.9" cy="40.2" r="1.1" fill="#ffffff" />
        <circle cx="46.9" cy="40.2" r="1.1" fill="#ffffff" />
        <circle cx="32.9" cy="42.5" r="0.45" fill="#ffffff" opacity="0.75" />
        <circle cx="48.9" cy="42.5" r="0.45" fill="#ffffff" opacity="0.75" />

        {/* Cute round spectacles & forehead goggles */}
        {avatarKey === 'reviewer' && (
          <g stroke="#3f2e21" strokeWidth="1.9" fill="rgba(255,255,255,0.16)">
            <circle cx="32" cy="41.5" r="6.4" />
            <circle cx="48" cy="41.5" r="6.4" />
            <line x1="38.4" y1="41.5" x2="41.6" y2="41.5" />
          </g>
        )}

        {avatarKey === 'tester' && (
          <g>
            <line x1="20" y1="29" x2="60" y2="29" stroke="#0f172a" strokeWidth="2.4" />
            <circle cx="32" cy="29" r="6.2" stroke="#0f172a" strokeWidth="2" fill="rgba(255,255,255,0.28)" />
            <circle cx="48" cy="29" r="6.2" stroke="#0f172a" strokeWidth="2" fill="rgba(255,255,255,0.28)" />
            <circle cx="30" cy="27.5" r="1.4" fill="#ffffff" opacity="0.7" />
            <circle cx="46" cy="27.5" r="1.4" fill="#ffffff" opacity="0.7" />
          </g>
        )}

        {/* Warm rosy felt cheeks & stitched yarn smile */}
        <ellipse cx="25.5" cy="47.5" rx="3.8" ry="2.2" fill={palette.blush} opacity="0.52" />
        <ellipse cx="54.5" cy="47.5" rx="3.8" ry="2.2" fill={palette.blush} opacity="0.52" />
        <path
          d="M36 47 Q40 51.2 44 47"
          stroke="#1e293b"
          strokeWidth="2.1"
          strokeLinecap="round"
        />

        {/* Role signature knitted necktie / bear charm */}
        {avatarKey === 'pmo' && (
          <g filter={enableWoolFilter ? `url(#${furFilterId})` : undefined}>
            <path d="M26 53.5 Q40 56 54 53.5" stroke="#1e3a8a" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M40 54.5 L36.8 64 L40 68 L43.2 64 Z" fill="#1e3a8a" />
          </g>
        )}

        {avatarKey === 'checker' && (
          <g>
            <ellipse cx="40" cy="45" rx="2.6" ry="1.8" fill="#5c4033" />
            <circle cx="40" cy="56" r="3" fill="#b45309" opacity="0.85" />
          </g>
        )}
      </svg>
    </span>
  );
};
