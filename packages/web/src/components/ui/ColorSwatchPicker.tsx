import React from 'react';
import { Check } from 'lucide-react';

const CURATED_COLORS = [
  { hex: '#64748b', name: '石板灰' },
  { hex: '#f59e0b', name: '琥珀金' },
  { hex: '#ec4899', name: '莓果粉' },
  { hex: '#6366f1', name: '靛蓝紫' },
  { hex: '#10b981', name: '翡翠绿' },
  { hex: '#14b8a6', name: '青松绿' },
  { hex: '#8b5cf6', name: '薰衣草' },
  { hex: '#06b6d4', name: '极光青' },
  { hex: '#3b82f6', name: '蓝宝石' },
];

interface ColorSwatchPickerProps {
  value: string;
  onChange: (hex: string) => void;
}

export const ColorSwatchPicker: React.FC<ColorSwatchPickerProps> = ({ value, onChange }) => {
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-2.5 py-1.5">
      {CURATED_COLORS.map((c) => {
        const active = value.toLowerCase() === c.hex.toLowerCase();
        return (
          <button
            key={c.hex}
            type="button"
            title={c.name}
            onClick={() => onChange(c.hex)}
            className={`flex h-5 w-5 items-center justify-center rounded-full transition-transform hover:scale-110 ${
              active ? 'ring-2 ring-white/80 ring-offset-1 ring-offset-slate-900' : ''
            }`}
            style={{ backgroundColor: c.hex }}
          >
            {active && <Check className="h-3 w-3 text-white drop-shadow" />}
          </button>
        );
      })}
    </div>
  );
};
