import { MAX_RATING } from '../../api/technicianFeedback';

/** "8.0 / 10" */
export const averageLabel = (average: number) => `${average.toFixed(1)} / ${MAX_RATING}`;

export const ratingsLabel = (count: number) => `${count} ${count === 1 ? 'rating' : 'ratings'}`;

export const averageOf = (ratings: number[]): number | null =>
  ratings.length ? ratings.reduce((sum, r) => sum + r, 0) / ratings.length : null;

/** 1-4 low, 5-7 middle, 8-10 good. */
export const ratingTone = (rating: number): 'low' | 'middle' | 'good' => (rating < 5 ? 'low' : rating < 8 ? 'middle' : 'good');

/** The word under the face. */
export const ratingWord = (rating: number) => ({ low: 'Poor', middle: 'Okay', good: 'Very good' })[ratingTone(rating)];
