import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCompanies } from '../scripts/parse-companies.ts';
import type { Company } from './companies.ts';
import { createCompanySearch } from './search.ts';

const { companies } = parseCompanies(readFileSync(new URL('../companies.csv', import.meta.url), 'utf8'));
const search = createCompanySearch(companies);
const quillonCin = 'U91543WB1991PTC100411';

function nameMatches(query: string, lookup = search) {
  const result = lookup(query);
  if (result.kind !== 'name') throw new Error(`Expected name search, got ${result.kind}`);
  return result.matches;
}

function example(cin: string, name: string, formerName: string | null = null): Company {
  return { cin, name, formerName, state: 'Delhi', status: 'Active', incorporated: '2000-01-01', paidUpCapitalInr: 0 };
}

describe('name search', () => {
  it('ranks exact registered names before former names and retains companies sharing a name', () => {
    const matches = nameMatches('Indrayani Healthcare Private Limited');
    expect(matches.map(({ company, field, tier }) => [company.cin, field, tier]).slice(0, 4)).toEqual([
      ['U85430KL1987PTC142059', 'current', 'exact'],
      ['U76948MH1992PTC107398', 'current', 'exact'],
      ['U24017WB2005PTC127948', 'former', 'exact'],
      ['U28050GJ2000PTC178227', 'former', 'exact'],
    ]);
  });

  it('expands legal suffix abbreviations on both sides and preserves the matched former name', () => {
    const [match] = nameMatches('  Everline Foods PRIVATE LIMITED  ');
    expect(match).toMatchObject({
      company: { cin: quillonCin },
      field: 'former',
      matchedName: 'Everline Foods Pvt Ltd',
      tier: 'exact',
    });
    expect(nameMatches('Kaveriya Trading Pvt. Ltd.')[0]).toMatchObject({ field: 'current', tier: 'exact' });
  });

  it.each([
    ['Indrayani Packaging (India) Private Limited', 'U89691DL2001PTC106302', 'U80723TN2002PTC165623'],
    ['Indrayani Packaging India Private Limited', 'U80723TN2002PTC165623', 'U89691DL2001PTC106302'],
  ])('prefers the entered punctuation for %s without losing the other registered name', (query, first, second) => {
    expect(nameMatches(query).slice(0, 2).map(({ company, tier }) => [company.cin, tier]))
      .toEqual([[first, 'exact'], [second, 'exact']]);
  });

  it('ranks an exact former name above a fuzzy current name and reports each CIN once', () => {
    const lookup = createCompanySearch([
      example('U12345DL2000PTC000001', 'Amberline Trading Limited'),
      example('U12345DL2000PTC000002', 'Amberlien Trading Private Limited', 'Amberlien Trading Limited'),
    ]);
    const matches = nameMatches('Amberlien Trading Limited', lookup);
    expect(matches.map(({ company, field, tier }) => [company.cin, field, tier])).toEqual([
      ['U12345DL2000PTC000002', 'former', 'exact'],
      ['U12345DL2000PTC000001', 'current', 'fuzzy'],
    ]);
  });

  it('ranks a stronger former token match above a current prefix and prefers current on a tie', () => {
    const lookup = createCompanySearch([
      example('U12345DL2000PTC000001', 'Northland Trading Limited'),
      example('U12345DL2000PTC000002', 'Dandelion Holdings Limited', 'North Trading Limited'),
      example('U12345DL2000PTC000003', 'North Trading Private Limited'),
    ]);
    expect(nameMatches('North Trading', lookup).map(({ company, field }) => [company.cin, field])).toEqual([
      ['U12345DL2000PTC000003', 'current'],
      ['U12345DL2000PTC000002', 'former'],
      ['U12345DL2000PTC000001', 'current'],
    ]);
  });

  it('matches partial names by tokens and prefixes and gives supplied words weight', () => {
    expect(nameMatches('Kaveri Trad')).toHaveLength(6);
    expect(nameMatches('Kaveri Trad').every(({ tier }) => tier === 'partial')).toBe(true);
    expect(nameMatches('Trading Kaveriya India').map(({ company }) => company.cin))
      .toContain('U63583TN2003PTC100274');
    expect(nameMatches('Kaveriya Trading India')[0].company.cin).toBe('U63583TN2003PTC100274');
  });

  it.each(['Manthan pr', 'Manthan pri', 'Manthan priv'])('uses an incomplete private suffix in %s', (query) => {
    const matches = nameMatches(query);
    expect(matches[0]).toMatchObject({
      company: { cin: 'U98838TN2007PTC117673' }, tier: 'partial', field: 'current',
    });
    expect(matches).toContainEqual(expect.objectContaining({
      company: expect.objectContaining({ cin: 'U55060GJ1987PTC151649' }), field: 'former', tier: 'partial',
    }));
    expect(matches.every(({ matchedName }) => /(?:Private Limited|Pvt Ltd)$/i.test(matchedName))).toBe(true);
  });

  it.each(['pr', 'pri', 'Man pr', 'Manth pr', 'Manthn pr', 'Manthan Zqxvob pr', 'pr Manthan'])(
    'keeps incomplete suffix matching conservative for %s', (query) => {
      expect(nameMatches(query)).toEqual([]);
    },
  );

  it('preserves an ordinary company-word prefix and keeps other core tokens meaningful', () => {
    const lookup = createCompanySearch([
      example('U12345DL2000PTC000001', 'Cedar Printing Limited'),
      example('U12345DL2000PTC000002', 'Cedar Trading Private Limited'),
      example('U12345DL2000PTC000003', 'Cedar Trading Limited'),
      example('U12345DL2000PTC000004', 'Cedar Consulting Private Limited'),
    ]);
    expect(nameMatches('Cedar pri', lookup).map(({ company }) => company.cin)).toEqual(['U12345DL2000PTC000001']);
    expect(nameMatches('Cedar Trad pr', lookup).map(({ company }) => company.cin)).toEqual(['U12345DL2000PTC000002']);
    expect(nameMatches('Cedar zh pr', lookup)).toEqual([]);
  });

  it('combines generated core typos with a compatible incomplete legal suffix', () => {
    const privateNames = companies.filter(c => c.name.endsWith(' Private Limited'));
    const publicNames = companies.filter(c => /(?<!Private) Limited$/.test(c.name));
    const replacements = [(word: string) => word[0] + word.slice(2),
      (word: string) => word[0] + 'q' + word.slice(2),
      (word: string) => word[0] + word[2] + word[1] + word.slice(3)];
    for (const [records, suffixes] of [[privateNames, ['pr', 'pri', 'priv', 'pvt lim']], [publicNames, ['li', 'lim']]] as const) {
      const cases = records.filter(c => /^[A-Za-z]{6,} [A-Za-z]{4,} /.test(c.name)).slice(0, 12);
      expect(cases).toHaveLength(12);
      for (const { name, cin } of cases) {
        const [first, second] = name.toLowerCase().split(' ');
        for (const suffix of suffixes) for (const change of replacements) {
          const edited = change(first);
          if (edited === first) continue;
          const query = edited + ' ' + second + ' ' + suffix;
          const matches = nameMatches(query);
          expect(matches.some(({ company, tier }) => company.cin === cin && tier === 'fuzzy'), query).toBe(true);
        }
      }
    }
  });

  it('keeps suffix fragments anchored, handles former names, and abstains on global typo ambiguity', () => {
    const first = example('U12345DL2000PTC000001', 'River Services Limited', 'Manthan Agro Private Limited');
    const duplicate = example('U12345DL2000PTC000002', 'Manthan Agro Private Limited');
    const competing = example('U12345DL2000PLC000003', 'Mantban Logistics Limited');
    const lookup = createCompanySearch([first, duplicate]);
    expect(nameMatches('mnathan agro pri', lookup).map(({ company, field }) => [company.cin, field]))
      .toEqual([[duplicate.cin, 'current'], [first.cin, 'former']]);
    expect(nameMatches('manthan agro lim', lookup)).toEqual([]);
    expect(nameMatches('mantxan agro pr', createCompanySearch([first, duplicate, competing]))).toEqual([]);
    for (const query of ['pr', 'pri', 'priv', 'li', 'lim', 'pvt lim', 'mnathan pr', 'mnathan zqxvob pr']) {
      expect(nameMatches(query, lookup), query).toEqual([]);
    }
  });

  it('prefers compatible suffixes and marks a different registered suffix only when requested', () => {
    const restricted = example('U12345DL2000PTC000001', 'Manthan Agro Private Limited');
    const limited = example('U12345DL2000PLC000002', 'Manthan Agro Limited');
    const lookup = createCompanySearch([restricted, limited]);
    const [exact, different] = nameMatches('Manthan Agro Limited', lookup);
    expect(exact.company.cin).toBe(limited.cin);
    expect(exact.legalSuffixMismatch).toBeUndefined();
    expect(different.legalSuffixMismatch).toEqual({ requested: 'limited', registered: 'private limited' });
    expect(nameMatches('Manthan Agro', lookup).every(match => !match.legalSuffixMismatch)).toBe(true);
    expect(nameMatches('Mnathan Agro Ltd', lookup).map(({ company }) => company.cin)).toEqual([limited.cin, restricted.cin]);
    const renamed = example('U12345DL2000PTC000003', 'Cedar Agro Private Limited', 'Manthan Agro Limited');
    expect(nameMatches('Manthan Agro Limited', createCompanySearch([renamed]))[0]).toMatchObject({
      field: 'former', tier: 'exact', legalSuffixMismatch: { requested: 'limited', registered: 'private limited' },
    });
    const compatibleFormer = example('U12345DL2000PLC000004', 'Zinc Services Limited', 'Manthan Agro Limited');
    expect(nameMatches('Manthan Agro Limited', createCompanySearch([renamed, compatibleFormer]))
      .map(({ company }) => company.cin)).toEqual([compatibleFormer.cin, renamed.cin]);
  });

  it('recovers adjacent transpositions with a supporting token', () => {
    expect(nameMatches('Kaveryia Trading')).toHaveLength(6);
    expect(nameMatches('Kaveryia Trading').every(({ tier }) => tier === 'fuzzy')).toBe(true);
  });

  it('uses an explicit legal suffix to rank equally close spellings', () => {
    expect(nameMatches('Bluepeak Inrfa India Pvt. Ltd.').slice(0, 2).map(({ company }) => company.cin))
      .toEqual(['U20298TN2003PTC150690', 'U26441RJ1988PLC100137']);
    expect(nameMatches('Bluepeak Inrfa India Limited')[0].company.cin).toBe('U26441RJ1988PLC100137');
    expect(nameMatches('Bluepeak Inrfa India')).toHaveLength(2);
  });

  it('recovers four-letter typos when another meaningful word matches exactly', () => {
    expect(nameMatches('Manthan Argo').map(({ company }) => company.cin)).toEqual([
      'U98838TN2007PTC117673', 'U55060GJ1987PTC151649', 'U34593KL2000PTC177268',
    ]);
    expect(nameMatches('Everline Fods')[0]).toMatchObject({
      company: { cin: quillonCin }, field: 'former', tier: 'fuzzy',
    });
  });

  it('handles an inserted or missing letter with an exact supporting token', () => {
    const lookup = createCompanySearch([example('U12345DL2000PTC000001', 'Cedar Trading Limited')]);
    for (const query of ['Cedaar Trading', 'Cedar Tradng']) {
      expect(nameMatches(query, lookup)[0]).toMatchObject({ tier: 'fuzzy', company: { name: 'Cedar Trading Limited' } });
    }
  });

  it('keeps distinct words available for both a prefix and a typo', () => {
    const lookup = createCompanySearch([example('U12345DL2000PTC000001', 'Pineapple Pinnacle Limited')]);
    expect(nameMatches('Pin Pineapplz', lookup)[0]).toMatchObject({
      tier: 'fuzzy',
      company: { name: 'Pineapple Pinnacle Limited' },
    });
  });

  it('recovers a distinctive single-word typo across multiple companies without requiring a second word', () => {
    const matches = nameMatches('Wetsbrooke');
    expect(matches.length).toBeGreaterThan(1);
    expect(matches.some(({ company }) => company.cin === 'U21546KA2008PLC103425')).toBe(true);
    expect(matches.every(({ matchedName, tier }) => /^Westbrooke\b/.test(matchedName) && tier === 'fuzzy')).toBe(true);
  });

  it('recovers an omitted letter in a six-letter word when the longer correction is unique', () => {
    const matches = nameMatches('Manthn');
    expect(matches.map(({ company }) => company.cin))
      .toEqual(nameMatches('Manthan').map(({ company }) => company.cin));
    expect(matches.every(({ tier }) => tier === 'fuzzy')).toBe(true);
  });

  it('requires a unique single-word correction and an exact anchor for four-letter typos', () => {
    const lookup = createCompanySearch([
      example('U12345DL2000PTC000001', 'Amberland Trading Limited'),
      example('U12345DL2000PTC000002', 'Amberlane Trading Limited'),
      example('U12345DL2000PTC000003', 'Alto Trading Limited'),
      example('U12345DL2000PTC000004', 'Cedar Trading Limited'),
    ]);
    expect(nameMatches('Amberlanx', lookup)).toEqual([]);
    expect(nameMatches('Atlo', lookup)).toEqual([]);
    expect(nameMatches('Atlo Trad', lookup)).toEqual([]);
    expect(nameMatches('Ceadr Trading', lookup)[0]).toMatchObject({ tier: 'fuzzy', company: { name: 'Cedar Trading Limited' } });
  });

  it('recovers two independently unambiguous typos only when standard matching returns no results', () => {
    const query = 'Kaveryia Tradnig';
    expect(nameMatches(query).map(({ company }) => company.cin))
      .toEqual(nameMatches('Kaveriya Trading').map(({ company }) => company.cin));
    expect(nameMatches(query).every(({ tier }) => tier === 'fuzzy')).toBe(true);

    const stronger = example('U12345DL2000PTC000039', 'Kaveriya Tradnigram Limited');
    const lookup = createCompanySearch([...companies, stronger]);
    expect(nameMatches(query, lookup).map(({ company }) => company.cin)).toEqual([stronger.cin]);
  });

  it.each([
    ['Mnathan argo', 'Manthan Agro', 'U98838TN2007PTC117673'],
    ['Eevrline fodos', 'Everline Foods', quillonCin],
  ])('recovers a short adjacent swap alongside a longer one in %s', (query, corrected, cin) => {
    const matches = nameMatches(query);
    const expected = nameMatches(corrected).map(({ company }) => company.cin);
    expect(matches.map(({ company }) => company.cin)).toEqual(expected);
    expect(matches).toContainEqual(expect.objectContaining({ company: expect.objectContaining({ cin }) }));
    expect(matches.every(({ tier }) => tier === 'fuzzy')).toBe(true);
  });

  it('suggests the unique supported phrase when a token has a competing spelling elsewhere', () => {
    const lookup = createCompanySearch([
      example('U12345DL2000PTC000001', 'Manthan Agro Private Limited'),
      example('U12345DL2000PTC000002', 'Ergo Logistics Limited'),
    ]);
    expect(lookup('Mnathan argo')).toEqual({ kind: 'name', matches: [], spellingSuggestion: 'manthan agro' });
    expect(nameMatches('manthan agro', lookup)[0].company.cin).toBe('U12345DL2000PTC000001');
  });

  it('abstains from unsupported or competing transposed phrases', () => {
    const lookup = createCompanySearch([
      example('U12345DL2000PTC000001', 'Manthan Agro Private Limited'),
      example('U12345DL2000PTC000002', 'Manthan Ergo Limited'),
      example('U12345DL2000PTC000003', 'Everline Foods Limited', 'Foods Agro Limited'),
    ]);
    for (const query of ['Mnathan argo', 'Eevrline argo', 'Mnathan Manhtan', 'Fodo argo', 'Mnathan argo zqxvob', 'Mnathan agxx']) {
      expect(lookup(query)).toEqual({ kind: 'name', matches: [] });
    }
  });

  it('prefers an ordinary match before recovering two transpositions', () => {
    const actual = example('U12345DL2000PTC000001', 'Mnathan Argo Limited');
    const fallback = example('U12345DL2000PTC000002', 'Manthan Agro Private Limited');
    expect(nameMatches('Mnathan argo', createCompanySearch([actual, fallback])).map(({ company }) => company.cin))
      .toEqual([actual.cin]);
  });

  it('recovers every combination of independently generated one-edit typos in two name words', () => {
    const edits = [
      (word: string) => word[0] + word.slice(2),
      (word: string) => word[0] + 'x' + word.slice(1),
      (word: string) => word[0] + 'q' + word.slice(2),
      (word: string) => word[0] + word[2] + word[1] + word.slice(3),
    ];
    for (const [first, second] of [['manthan', 'agro'], ['everline', 'foods']]) {
      const expected = nameMatches(first + ' ' + second).map(({ company }) => company.cin);
      for (const editFirst of edits) {
        for (const editSecond of edits) {
          const shortDeletion = editSecond(second).length < 4;
          const query = editFirst(first) + ' ' + editSecond(second);
          const matches = nameMatches(query);
          expect(matches.map(({ company }) => company.cin), query).toEqual(shortDeletion ? [] : expected);
          expect(matches.every(({ tier }) => tier === 'fuzzy'), query).toBe(true);
        }
      }
    }
  });

  it('recovers mixed edits on a former name and retains an exact supporting word', () => {
    const lookup = createCompanySearch([
      example('U12345DL2000PTC000001', 'Quillon Foods Limited', 'Everline Foods Coastal Private Limited'),
      example('U12345DL2000PTC000002', 'Everline Foods Inland Private Limited'),
    ]);
    expect(nameMatches('Eerline Foxods Coastal private limited', lookup)).toMatchObject([
      { field: 'former', tier: 'fuzzy', company: { cin: 'U12345DL2000PTC000001' } },
    ]);
  });

  it('offers the uniquely supported phrase as a suggestion when a global correction is ambiguous', () => {
    const anchored = example('U12345DL2000PTC000001', 'Manthan Agro Private Limited');
    const competitor = example('U12345DL2000PTC000002', 'Ergo Logistics Limited');
    const competingPhrase = example('U12345DL2000PTC000003', 'Manthan Ergo Limited');
    const query = 'mnthan argo Pvt Ltd';
    expect(createCompanySearch([anchored, competitor])(query)).toEqual({
      kind: 'name', matches: [], spellingSuggestion: 'manthan agro private limited',
    });
    expect(createCompanySearch([anchored, competingPhrase])(query)).toEqual({ kind: 'name', matches: [] });
    const prefixCompetitor = example('U12345DL2000PTC000004', 'Argos Logistics Limited');
    expect(createCompanySearch([anchored, prefixCompetitor])(query)).toEqual({
      kind: 'name', matches: [], spellingSuggestion: 'manthan agro private limited',
    });
  });

  it('suggests weak short-word pairs and abstains on an unsupported, reused, or third correction', () => {
    const lookup = createCompanySearch([
      example('U12345DL2000PTC000001', 'Cedar Agro Coastal Limited'),
      example('U12345DL2000PTC000002', 'Manthan Coastal Limited', 'Everline Agro Limited'),
    ]);
    expect(lookup('Cdar Ago')).toEqual({ kind: 'name', matches: [] });
    expect(lookup('Ceadr Agrx')).toEqual({ kind: 'name', matches: [], spellingSuggestion: 'cedar agro' });
    for (const query of ['Ceadr Agrx Costal', 'Mnthan Argo', 'Manthann Mnthan', 'Ceadr Agrx Zqxvob']) {
      expect(lookup(query)).toEqual({ kind: 'name', matches: [] });
    }
  });

  it('abstains when either of two misspelled words has ambiguous corrections', () => {
    const lookup = createCompanySearch([
      example('U12345DL2000PTC000001', 'Amberland Trading Limited'),
      example('U12345DL2000PTC000002', 'Amberlane Trading Limited'),
    ]);
    expect(nameMatches('Amberlanx Trdaing', lookup)).toEqual([]);
  });

  it.each([
    'Zqxvob Pmrgtk', 'Kaveriya Trading Zqxvob', 'Kaveryia Zqxvob', 'Kaveryia Tradnig Zqxvob', 'Manthan Aor',
    'Private Limited', 'Va', 'Vas', 'UP',
  ])
  ('returns no name matches for %s', (query) => {
    expect(nameMatches(query)).toEqual([]);
  });

  it('does not satisfy two distinct query tokens using one name token', () => {
    expect(nameMatches('Kaveri Kaveriya')).toEqual([]);
  });

  it('breaks ties by registered name, state, and CIN regardless of source order', () => {
    const lookup = createCompanySearch([...companies].reverse());
    const query = 'Kaveriya Trading Private Limited';
    const rankedCins = (matches: ReturnType<typeof nameMatches>) =>
      matches.filter(({ tier }) => tier === 'exact').map(({ company }) => company.cin);
    expect(rankedCins(nameMatches(query))).toEqual([
      'U50182KA1985PTC129592',
      'U80190KA2024PTC165760',
      'U34950MH2019PTC101370',
      'U66002MH2011PTC161650',
      'U36548UP1993PTC155348',
    ]);
    expect(lookup(query)).toEqual(search(query));
  });
});

describe('CIN search', () => {
  it('normalizes legal separator positions in exact and near CINs from the catalog', () => {
    const grouped = (cin: string) => cin.replace(/^(.{6})(.{2})(.{4})(.{3})(.{6})$/, '$1-$2-$3-$4-$5');
    for (const { cin } of companies) {
      expect(search(grouped(cin).toLowerCase())).toMatchObject({ kind: 'cin', exact: { cin }, suggestions: [] });
    }
    const edited = grouped(quillonCin).slice(0, -1);
    expect(search(edited)).toMatchObject({ kind: 'cin', exact: null, suggestions: [{ cin: quillonCin }] });
    expect(search('Indrayani-Packaging India Private Limited').kind).toBe('name');
  });

  it('normalizes case and pasted whitespace and returns only the exact match', () => {
    expect(search('  u91543wb 1991ptc100411\n')).toMatchObject({
      kind: 'cin', exact: { cin: quillonCin }, suggestions: [],
    });
  });

  it.each([
    'U91543WB1991PTC100441', // digit substitution
    'U91543WB1991PTC100141', // adjacent digit swap
    'U9I543WB1991PTC100411', // letter in a digit position
    'U91543W81991PTC100411', // digit in a letter position
    'U9154W3B1991PTC100411', // adjacent letter and digit swap
    'U91543WB1991PTC10041!', // punctuation in a digit position
    'U9154WB1991PTC100411', // missing digit
    'U915437WB1991PTC100411', // extra digit
  ])('returns suggestions without an exact match for %s', (query) => {
    const result = search(query);
    expect(result).toMatchObject({ kind: 'cin', exact: null });
    if (result.kind !== 'cin') throw new Error('Expected a CIN search');
    expect(result.suggestions.map(({ cin }) => cin)).toContain(quillonCin);
  });

  it('returns no suggestions for an unrelated CIN or one requiring two substitutions', () => {
    for (const query of ['L00000AA2020PLC000000', 'U91543WB1991PTC100499']) {
      expect(search(query)).toEqual({ kind: 'cin', exact: null, suggestions: [] });
    }
  });

  it('keeps nearly complete CIN suggestions separate from shorter fragments', () => {
    expect(search('U915WB1991PTC100411')).toEqual({ kind: 'name', matches: [] });
  });

  it('sorts equidistant suggestions and suppresses them when an exact match exists', () => {
    const alpha = example('U12345DL2000PTC000001', 'Alpha Limited');
    const beta = example('U12345DL2000PTC000002', 'Beta Limited');
    const query = 'U12345DL2000PTC000003';

    expect(createCompanySearch([beta, alpha])(query)).toEqual({ kind: 'cin', exact: null, suggestions: [alpha, beta] });
    expect(createCompanySearch([alpha, beta])(query)).toEqual({ kind: 'cin', exact: null, suggestions: [alpha, beta] });
    expect(createCompanySearch([alpha, beta])(alpha.cin)).toEqual({ kind: 'cin', exact: alpha, suggestions: [] });
  });
});

describe('query boundaries', () => {
  it.each(['', '  \t\n '])('returns the blank state for %j', (query) => {
    expect(search(query)).toEqual({ kind: 'blank' });
  });

  it('accepts 160 trimmed characters and rejects longer text before matching', () => {
    expect(search(`  ${'x'.repeat(160)}  `)).toEqual({ kind: 'name', matches: [] });
    expect(search('x'.repeat(161))).toEqual({ kind: 'too-long', maxLength: 160 });
    expect(search(`Kaveriya Trading ${'x'.repeat(50_000)}`)).toEqual({ kind: 'too-long', maxLength: 160 });
  });
});
