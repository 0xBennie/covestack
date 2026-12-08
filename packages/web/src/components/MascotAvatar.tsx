import React from 'react';
import {
  CheckCircle2,
  Compass,
  FileText,
  GitCompare,
  Layers,
  LayoutGrid,
  Lightbulb,
  ScanSearch,
  Search,
  Terminal,
  type LucideIcon,
} from 'lucide-react';

interface MascotAvatarProps {
  avatarKey: string;
  accentColor?: string;
  size?: number;
  working?: boolean;
  interactive?: boolean;
  className?: string;
}

const GLYPH_MAP: Record<string, LucideIcon> = {
  pmo: Compass,
  idea: Lightbulb,
  frontend: LayoutGrid,
  backend: Terminal,
  reviewer: GitCompare,
  tester: CheckCircle2,
  copywriter: FileText,
  researcher: Search,
  checker: ScanSearch,
};

export const MascotAvatar: React.FC<MascotAvatarProps> = ({
  avatarKey,
  size = 36,
  working = false,
  interactive = false,
  className = '',
}) => {
  const Icon = GLYPH_MAP[avatarKey] || Layers;
  const iconPx = Math.max(13, Math.round(size * 0.46));
  const radiusPx = Math.max(8, Math.round(size * 0.27));

  return (
    <div
      className={[
        'relative inline-flex shrink-0 select-none items-center justify-center transition-transform duration-200',
        interactive ? 'hover:scale-[1.03]' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      style={{
        width: size,
        height: size,
        borderRadius: radiusPx,
        background: 'var(--cw-card-soft)',
        border: '1px solid var(--cw-border-strong)',
        boxShadow: 'var(--cw-specular)',
        color: 'var(--cw-text)',
      }}
    >
      {working && (
        <span
          aria-hidden
          className="cw-orbital-ring pointer-events-none absolute -inset-1"
          style={{
            borderRadius: radiusPx + 3,
            border: '1.5px solid var(--cw-border-strong)',
          }}
        />
      )}
      <Icon
        style={{ width: iconPx, height: iconPx }}
        strokeWidth={1.75}
        className="opacity-85"
      />
    </div>
  );
};
