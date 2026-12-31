import { expect, it } from 'vitest';
import type { FilterDiagnostics } from './filters.ts';
import { recoveryMessage } from './registry-view.ts';
import { nameQueryGuidance } from './search-feedback.ts';

const diagnostics: FilterDiagnostics = {
  kind: 'all-hidden', totalCount: 0, visibleCount: 0, hiddenCount: 0, hiddenByTier: {}, recoveries: [],
};

it.each([
  ['name', 'all-hidden', 1, 0, '1 match'],
  ['name', 'all-hidden', 3, 0, '3 matches'],
  ['name', 'all-hidden', 2, 1, '1 exact match and 1 other match'],
  ['name', 'all-hidden', 4, 2, '2 exact matches and 2 other matches'],
  ['name', 'stronger-hidden', 2, 0, '2 stronger matches'],
  ['cin-suggestions', 'all-hidden', 1, 0, '1 possible CIN match'],
  ['cin-suggestions', 'all-hidden', 3, 0, '3 possible CIN matches'],
  ['browse', 'all-hidden', 2, 0, '2 companies'],
] as const)('describes %s recovery with %s diagnostics and %i hidden', (kind, state, hiddenCount, exact, label) => {
  expect(recoveryMessage(kind, { ...diagnostics, kind: state, hiddenCount, hiddenByTier: { exact } }))
    .toBe('Your filters hide ' + label + '.');
});

it('keeps the hidden exact CIN notice distinct from possible matches', () => {
  expect(recoveryMessage('cin-exact', diagnostics)).toBe('Your filters hide the exact CIN match.');
});

it('offers relevant guidance for short terms and suffix-only searches without changing validation', () => {
  expect(nameQueryGuidance('a')).toBe('Enter more of the company name or use the full CIN.');
  for (const suffix of ['pr', 'priv', 'li', 'lim', 'Pvt. Lim.', 'Private Limited']) {
    expect(nameQueryGuidance(suffix)).toBe('Add a distinctive part of the company name before the legal suffix.');
  }
  for (const query of ['A & B', 'Girnr', '', 'x'.repeat(161)]) expect(nameQueryGuidance(query)).toBeUndefined();
});
