import React, { useEffect, useRef } from 'react';
import { Animated } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { palette } from '../../theme';
import { ratingTone } from './feedbackFormat';

const FACE = {
  low: { color: '#F87171', mouth: 'M17 33Q24 29.5 31 33' },
  middle: { color: palette.warning600, mouth: 'M16 31Q24 35.5 32 31' },
  good: { color: palette.success600, mouth: 'M14 28Q24 41 34 28' },
};

/** One of three faces for the rating: a little sad (1-3), small smile (4-6), big smile (7-10). Grey and plain before a rating. */
export function RatingFace({ rating, size = 88 }: { rating: number | null; size?: number }) {
  const scale = useRef(new Animated.Value(1)).current;
  const tone = rating === null ? null : ratingTone(rating);
  useEffect(() => {
    if (tone === null) return;
    scale.setValue(0.85);
    Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 20, bounciness: 12 }).start();
  }, [tone, scale]);

  return (
    <Animated.View style={{ transform: [{ scale }] }} importantForAccessibility="no-hide-descendants">
      <Svg width={size} height={size} viewBox="0 0 48 48">
        <Circle cx={24} cy={24} r={23} fill={tone ? FACE[tone].color : palette.ink400} />
        <Circle cx={17} cy={20} r={2.8} fill={palette.white} />
        <Circle cx={31} cy={20} r={2.8} fill={palette.white} />
        <Path d={tone ? FACE[tone].mouth : 'M15 32H33'} stroke={palette.white} strokeWidth={3} strokeLinecap="round" fill="none" />
      </Svg>
    </Animated.View>
  );
}
