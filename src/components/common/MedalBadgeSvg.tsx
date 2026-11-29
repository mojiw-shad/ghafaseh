import React from 'react';
import type { Medal } from '../../types/models';

interface MedalBadgeSvgProps {
  kind: Medal['kind'];
  tier: string | null;
  locked?: boolean;
  spineColor?: string;
  label?: string;
  size?: number;
}

export const MedalBadgeSvg: React.FC<MedalBadgeSvgProps> = ({
  kind,
  tier,
  locked = false,
  spineColor = '#8B4333',
  label,
  size = 64,
}) => {
  const gradId = React.useId();

  let c1 = '#E3B341';
  let c2 = '#C9922A';
  if (locked) {
    c1 = '#EDE4D3';
    c2 = '#E0D4BF';
  } else if (kind === 'book') {
    c1 = spineColor;
    c2 = '#3B2A20';
  } else if (tier === 'silver') {
    c1 = '#C9CED3';
    c2 = '#9AA3AB';
  } else if (tier === 'bronze') {
    c1 = '#C98A5A';
    c2 = '#9C5F36';
  } else if (kind === 'streak') {
    c1 = '#E0A33A';
    c2 = '#C0502F';
  } else if (kind === 'special') {
    c1 = '#8FB090';
    c2 = '#5B7C99';
  }

  const strokeInk = locked ? '#B8A894' : '#FFFBF3';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 80 80"
      className="shrink-0 select-none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={gradId} cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor={c1} />
          <stop offset="100%" stopColor={c2} />
        </radialGradient>
      </defs>
      <circle cx="40" cy="40" r="36" fill={`url(#${gradId})`} />
      <circle
        cx="40"
        cy="40"
        r="30"
        fill="none"
        stroke={strokeInk}
        strokeWidth="1.5"
        strokeOpacity={locked ? 0.55 : 0.65}
        strokeDasharray={kind === 'book' ? '3 2' : undefined}
      />

      {kind === 'streak' ? (
        <path
          d="M41 18c2 8-5 12-5 19 0 4 3 7 6 7 4 0 6-3 6-7 0-3-1-6-3-9 5 3 9 9 9 16 0 8-6 15-14 15s-14-7-14-15c0-9 7-17 15-26z"
          fill="none"
          stroke={strokeInk}
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : kind === 'book' ? (
        <>
          <path
            d="M25 27c0-2 2-4 4-4h22c2 0 4 2 4 4v26c0 2-2 4-4 4H29c-2 0-4-2-4-4V27z"
            fill="none"
            stroke={strokeInk}
            strokeWidth="2.2"
          />
          <line x1="33" y1="23" x2="33" y2="57" stroke={strokeInk} strokeWidth="1.8" />
          {label ? (
            <text
              x="44"
              y="43"
              textAnchor="middle"
              fill={strokeInk}
              fontSize="9"
              fontWeight="600"
            >
              {label.slice(0, 6)}
            </text>
          ) : null}
        </>
      ) : kind === 'vocab' ? (
        <path
          d="M26 28h28M26 40h20M26 52h24"
          stroke={strokeInk}
          strokeWidth="2.6"
          strokeLinecap="round"
        />
      ) : kind === 'day' ? (
        <circle
          cx="40"
          cy="40"
          r="11"
          fill="none"
          stroke={strokeInk}
          strokeWidth="2.4"
        />
      ) : (
        <path
          d="M40 21l5.4 11 12.1 1.8-8.8 8.5 2.1 12.1L40 48.7l-10.8 5.7 2.1-12.1-8.8-8.5 12.1-1.8z"
          fill="none"
          stroke={strokeInk}
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
};
