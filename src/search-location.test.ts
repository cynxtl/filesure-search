import { expect, it } from 'vitest';
import { readSearchLocation, searchLocationParams } from './search-location.ts';

it('round-trips punctuation, multiple filters and a numbered page', () => {
  const state = { query: 'A & B (India)', filters: { state: ['Delhi', 'Tamil Nadu'], status: ['Active'] }, page: 3 };
  expect(readSearchLocation('?' + searchLocationParams(state))).toEqual(state);
  expect(searchLocationParams({ ...state, page: 1 }).has('page')).toBe(false);
});

it.each(['', '?page=2&state=Delhi', '?q=+++', '?q=...', '?q=a&q=b', '?q=' + 'x'.repeat(161)])(
  'restores the landing page for %s', (value) => expect(readSearchLocation(value)).toBeUndefined(),
);

it.each(['3.5', '0', '-2', '02', '2&page=3', '9007199254740991'])(
  'defaults malformed pages to one (%s)', (page) =>
    expect(readSearchLocation('?q=Manthan&page=' + page)?.page).toBe(1),
);

it('trims and deduplicates filters, drops unsupported keys and ignores oversized or excessive selections', () => {
  const params = new URLSearchParams({ q: ' Manthan ', type: 'PLC', sort: 'name-asc' });
  for (const state of [' Delhi ', 'Delhi', '', 'x'.repeat(121)]) params.append('state', state);
  for (let i = 0; i < 33; i++) params.append('status', String(i));
  const state = readSearchLocation(params.toString());
  expect(state).toEqual({ query: 'Manthan', filters: { state: ['Delhi'] }, page: 1 });
  expect(searchLocationParams(state).toString()).toBe('q=Manthan&state=Delhi');
});
