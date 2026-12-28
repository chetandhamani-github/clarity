import React from 'react';
import Svg, { Defs, LinearGradient, Path, Stop, G } from 'react-native-svg';
import { useTheme } from '@/theme';

interface ClarityLogoProps {
  size?: number;
  variant?: 'auto' | 'gold' | 'bronze' | 'white';
}

export function ClarityLogo({ size = 44, variant = 'auto' }: ClarityLogoProps) {
  const { theme } = useTheme();
  const resolved = variant === 'auto' ? (theme === 'dark' ? 'gold' : 'bronze') : variant;
  const gradientId = `clarityLogo_${resolved}`;

  const stops =
    resolved === 'white'
      ? null
      : resolved === 'bronze'
        ? [
            { offset: '0%', color: '#C48E18' },
            { offset: '45%', color: '#845C06' },
            { offset: '100%', color: '#5C4000' },
          ]
        : [
            { offset: '0%', color: '#FFECAD' },
            { offset: '30%', color: '#F7BD48' },
            { offset: '70%', color: '#E09C1E' },
            { offset: '100%', color: '#B0720A' },
          ];

  const fillRef = stops ? `url(#${gradientId})` : '#FFFFFF';

  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessibilityLabel="Clarity logo">
      {stops && (
        <Defs>
          <LinearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
            {stops.map((s) => (
              <Stop key={s.offset} offset={s.offset} stopColor={s.color} />
            ))}
          </LinearGradient>
        </Defs>
      )}
      <G transform="translate(-1.67, 0)">
        <Path
          d="M 70.75 78.56 A 35.3 35.3 0 1 1 70.75 21.44"
          fill="none"
          stroke={fillRef}
          strokeWidth={13.4}
          strokeLinecap="round"
        />
        <Path
          d="M 95.33 50 Q 86.13 52.59 83.54 61.79 Q 80.95 52.59 71.75 50 Q 80.95 47.41 83.54 38.21 Q 86.13 47.41 95.33 50 Z"
          fill={fillRef}
        />
      </G>
    </Svg>
  );
}
