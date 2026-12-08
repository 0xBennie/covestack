import React from 'react';

export type EngineVendorKey =
  | 'claude'
  | 'openai'
  | 'gemini'
  | 'deepseek'
  | 'catpaw'
  | 'openrouter'
  | 'api'
  | 'cli';

export function resolveEngineVendor(input: {
  id?: string;
  type?: string;
  name?: string;
  baseUrl?: string;
}): EngineVendorKey {
  const hay = [input.id, input.type, input.name, input.baseUrl]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (hay.includes('openrouter')) return 'openrouter';
  if (hay.includes('claude') || hay.includes('anthropic')) return 'claude';
  if (hay.includes('gemini') || hay.includes('antigravity') || hay.includes('generativelanguage'))
    return 'gemini';
  if (hay.includes('deepseek') || hay.includes('dsh')) return 'deepseek';
  if (hay.includes('catpaw')) return 'catpaw';
  if (hay.includes('codex') || hay.includes('openai') || hay.includes('chatgpt')) return 'openai';
  if (input.type === 'api') return 'api';
  return 'cli';
}

interface EngineBrandIconProps {
  vendor: EngineVendorKey;
  size?: number;
  className?: string;
}

export const EngineBrandIcon: React.FC<EngineBrandIconProps> = ({
  vendor,
  size = 18,
  className = '',
}) => {
  switch (vendor) {
    case 'claude':
      // Claude iconic 12-spoke organic starburst mark
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <g stroke="currentColor" strokeWidth="2.05" strokeLinecap="round">
            <line x1="12" y1="2.6" x2="12" y2="8.4" />
            <line x1="12" y1="15.6" x2="12" y2="21.4" />
            <line x1="2.6" y1="12" x2="8.4" y2="12" />
            <line x1="15.6" y1="12" x2="21.4" y2="12" />
            <line x1="5.35" y1="5.35" x2="9.45" y2="9.45" />
            <line x1="14.55" y1="14.55" x2="18.65" y2="18.65" />
            <line x1="18.65" y1="5.35" x2="14.55" y2="9.45" />
            <line x1="9.45" y1="14.55" x2="5.35" y2="18.65" />
            <line x1="8.4" y1="3.3" x2="10.55" y2="8.5" strokeWidth="1.65" />
            <line x1="15.6" y1="20.7" x2="13.45" y2="15.5" strokeWidth="1.65" />
            <line x1="20.7" y1="8.4" x2="15.5" y2="10.55" strokeWidth="1.65" />
            <line x1="3.3" y1="15.6" x2="8.5" y2="13.45" strokeWidth="1.65" />
          </g>
          <circle cx="12" cy="12" r="2.35" fill="currentColor" />
        </svg>
      );

    case 'openai':
      // OpenAI / Codex 6-fold interwoven hexagonal knot
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <path
            d="M21.02 10.12a5.15 5.15 0 0 0-.44-4.23 5.24 5.24 0 0 0-5.63-2.52A5.17 5.17 0 0 0 11.06 1.6a5.24 5.24 0 0 0-5 3.63 5.16 5.16 0 0 0-3.45 2.5A5.25 5.25 0 0 0 3.25 13.9a5.15 5.15 0 0 0 .44 4.23 5.24 5.24 0 0 0 5.63 2.52 5.17 5.17 0 0 0 3.89 1.75 5.24 5.24 0 0 0 5.01-3.64 5.16 5.16 0 0 0 3.44-2.5 5.25 5.25 0 0 0-.64-6.14Z"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
          <polygon
            points="12,7.6 15.8,9.8 15.8,14.2 12,16.4 8.2,14.2 8.2,9.8"
            stroke="currentColor"
            strokeWidth="1.55"
            strokeLinejoin="round"
          />
          <g stroke="currentColor" strokeWidth="1.45" strokeLinecap="round">
            <line x1="12" y1="7.6" x2="15.8" y2="3.7" />
            <line x1="15.8" y1="9.8" x2="20.6" y2="9.8" />
            <line x1="15.8" y1="14.2" x2="18.2" y2="18.4" />
            <line x1="12" y1="16.4" x2="8.2" y2="20.3" />
            <line x1="8.2" y1="14.2" x2="3.4" y2="14.2" />
            <line x1="8.2" y1="9.8" x2="5.8" y2="5.6" />
          </g>
        </svg>
      );

    case 'gemini':
      // Gemini / Antigravity 4-point concave sparkle star
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <path
            d="M12 2.25C12.42 7.58 16.42 11.58 21.75 12C16.42 12.42 12.42 16.42 12 21.75C11.58 16.42 7.58 12.42 2.25 12C7.58 11.58 11.58 7.58 12 2.25Z"
            fill="currentColor"
          />
        </svg>
      );

    case 'deepseek':
      // DeepSeek / DSH minimalist geometric whale mark
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <path
            d="M3.2 13.3C3.2 8.95 6.85 5.8 11.6 5.8C15.1 5.8 17.65 7.55 18.8 10.15L21.3 8.15C21.55 9.85 21.05 11.55 19.9 12.6C20.85 13.3 21.45 14.55 21.4 16.05L18.75 14.45C17.35 16.8 14.65 18.2 11.35 18.2C6.75 18.2 3.2 15.95 3.2 13.3Z"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M5.2 14.05C7.5 14.95 10.45 14.85 13.1 13.6"
            stroke="currentColor"
            strokeWidth="1.45"
            strokeLinecap="round"
          />
          <circle cx="8.4" cy="10.6" r="1.15" fill="currentColor" />
        </svg>
      );

    case 'catpaw':
      // CatPaw minimalist 4-toe + cushion mark
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <ellipse cx="6.1" cy="9.7" rx="1.65" ry="2.2" transform="rotate(-18 6.1 9.7)" fill="currentColor" />
          <ellipse cx="10.05" cy="6.9" rx="1.65" ry="2.25" transform="rotate(-6 10.05 6.9)" fill="currentColor" />
          <ellipse cx="13.95" cy="6.9" rx="1.65" ry="2.25" transform="rotate(6 13.95 6.9)" fill="currentColor" />
          <ellipse cx="17.9" cy="9.7" rx="1.65" ry="2.2" transform="rotate(18 17.9 9.7)" fill="currentColor" />
          <path
            d="M12 11.3C9.6 11.3 7.3 13.35 7.3 15.65C7.3 17.4 8.65 18.6 10.35 18.6C11.05 18.6 11.55 18.35 12 18.35C12.45 18.35 12.95 18.6 13.65 18.6C15.35 18.6 16.7 17.4 16.7 15.65C16.7 13.35 14.4 11.3 12 11.3Z"
            fill="currentColor"
          />
        </svg>
      );

    case 'openrouter':
      // OpenRouter split-arrow routing mark
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <path
            d="M4 12H10.2L14.4 7.5H20M10.2 12L14.4 16.5H20M17.4 5L20 7.5L17.4 10M17.4 14L20 16.5L17.4 19"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'api':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.7" />
          <path
            d="M3.8 12H20.2M12 3.6C14.3 5.9 15.5 8.85 15.5 12C15.5 15.15 14.3 18.1 12 20.4C9.7 18.1 8.5 15.15 8.5 12C8.5 8.85 9.7 5.9 12 3.6Z"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
      );

    default:
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <rect
            x="3.5"
            y="4.5"
            width="17"
            height="15"
            rx="3.5"
            stroke="currentColor"
            strokeWidth="1.75"
          />
          <path
            d="M7.5 9.5L10.5 12L7.5 14.5M12.5 14.5H16"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
};
