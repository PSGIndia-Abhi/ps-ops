import { averageLabel, averageOf, ratingsLabel, ratingTone, ratingWord } from '../src/screens/technicianFeedback/feedbackFormat';

test('the average is written out of 10', () => {
  expect(averageOf([])).toBeNull();
  expect(averageLabel(averageOf([8])!)).toBe('8.0 / 10');
  expect(averageLabel(averageOf([7, 8, 8])!)).toBe('7.7 / 10');
});

test('one rating, many ratings', () => {
  expect(ratingsLabel(1)).toBe('1 rating');
  expect(ratingsLabel(3)).toBe('3 ratings');
});

test('low, middle and good ratings', () => {
  expect([1, 4, 5, 6.9, 7, 10].map(ratingTone)).toEqual(['low', 'low', 'middle', 'middle', 'good', 'good']);
});

test('the word for each rating', () => {
  expect([1, 4, 5, 6, 7, 10].map(ratingWord)).toEqual(['Poor', 'Poor', 'Okay', 'Okay', 'Very good', 'Very good']);
});
