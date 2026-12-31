import { CIN_SHAPE, cinShape, compareCompanies, type Company } from '../companies.ts';
import { isWithinTwoEdits } from '../edit-distance.ts';
import { classifyCompanyQuery, incompleteLegalSuffix, isLegalSuffixOnly, rankCompanyNames, type NameForm, type SearchResult } from '../search.ts';
import { transaction, type SqlSession } from './sql-session.ts';

const companyColumns =
  'cin, name, former_name, state, status, to_char(incorporated, \'YYYY-MM-DD\') AS incorporated, paid_up_capital_inr::text';
const companyTable = 'filesure.companies';
const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const digits = '0123456789';

export const indexedSearchSql = {
  exactCin: 'SELECT ' + companyColumns + ' FROM ' + companyTable + ' WHERE cin = $1',
  cinNeighbors: 'SELECT ' + companyColumns + ' FROM ' + companyTable + ' WHERE cin = ANY($1::text[])',
  vocabulary: [
    'WITH request AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS q(token text, prefix boolean))',
    'SELECT term FROM request CROSS JOIN LATERAL (SELECT term FROM filesure.search_terms WHERE term = token LIMIT 1) AS exact',
    "UNION SELECT term FROM request CROSS JOIN LATERAL (SELECT term FROM filesure.search_terms WHERE term ~>=~ token AND term ~<~ (token || U&'\\+10FFFF') OFFSET 0) AS range WHERE prefix",
    'UNION SELECT term FROM filesure.search_term_keys WHERE key = ANY($2::text[])',
  ].join(' '),
  companies: [
    'WITH candidates AS (',
    'SELECT cin FROM ' + companyTable + ' WHERE normalized_name = $1',
    'UNION SELECT cin FROM ' + companyTable + ' WHERE normalized_former_name = $1',
    'UNION SELECT cin',
    'FROM jsonb_to_recordset($2::jsonb) AS q(token text, term text)',
    // Preserve the parameterized term lookup. A flattened join can scan all postings.
    'CROSS JOIN LATERAL (SELECT cin, field FROM filesure.company_name_terms WHERE term = q.term OFFSET 0) AS posting',
    'GROUP BY cin, field HAVING count(DISTINCT token) = $3)',
    'SELECT company.* FROM candidates CROSS JOIN LATERAL (',
    'SELECT ' + companyColumns + ' FROM ' + companyTable + ' WHERE cin = candidates.cin LIMIT 1',
    ') AS company',
  ].join(' '),
};

function readCompanies(rows: Record<string, unknown>[]): Company[] {
  return rows.map((row) => ({
    cin: String(row.cin), name: String(row.name),
    formerName: row.former_name === null ? null : String(row.former_name),
    state: String(row.state), status: String(row.status),
    incorporated: String(row.incorporated), paidUpCapitalInr: Number(row.paid_up_capital_inr),
  }));
}

function cinNeighbors(cin: string): string[] {
  const keys = new Set<string>();
  const add = (key: string) => {
    if (key !== cin && cinShape(key) === CIN_SHAPE) keys.add(key);
  };
  for (let i = 0; i <= cin.length; i++) {
    if (cin.length < CIN_SHAPE.length) {
      for (const char of CIN_SHAPE[i] === 'L' ? letters : digits) {
        add(cin.slice(0, i) + char + cin.slice(i));
      }
    } else if (cin.length > CIN_SHAPE.length) {
      add(cin.slice(0, i) + cin.slice(i + 1));
    } else if (i < cin.length) {
      for (const char of CIN_SHAPE[i] === 'L' ? letters : digits) {
        add(cin.slice(0, i) + char + cin.slice(i + 1));
      }
      if (i + 1 < cin.length) add(cin.slice(0, i) + cin[i + 1] + cin[i] + cin.slice(i + 2));
    }
  }
  return [...keys];
}

// One or two edits imply a shared key after at most two deletions from each word.
// An adjacent swap needs only one deletion to recover the same subsequence.
function possibleTermKeys(tokens: readonly string[]): string[] {
  const keys = new Set<string>();
  for (const token of tokens) {
    const chars = [...token];
    keys.add(token);
    for (let i = 0; i < chars.length; i++) {
      const before = chars.slice(0, i).join('');
      keys.add(before + chars.slice(i + 1).join(''));
      for (let j = i + 1; j < chars.length; j++) {
        keys.add(before + chars.slice(i + 1, j).join('') + chars.slice(j + 1).join(''));
      }
    }
  }
  return [...keys];
}

async function retrieveNames(session: SqlSession, form: NameForm, suffixFragment = false) {
  const single = form.tokens.length === 1;
  const minPrefix = single ? 4 : 3;
  const minTypo = single ? 6 : 4;
  const typoTokens = form.tokens.filter((token) => token.length >= minTypo);
  const request = form.tokens.map((token) => ({ token, prefix: token.length >= minPrefix }));
  const { rows } = await session.query(indexedSearchSql.vocabulary, [
    JSON.stringify(request), possibleTermKeys(typoTokens),
  ]);

  // The deletion index is a superset. Validate edit distance before visiting postings.
  // Keep this vocabulary global, including terms whose companies fail the posting join.
  const vocabulary = new Set<string>();
  const alternatives: { token: string; term: string }[] = [];
  for (const { term: value } of rows) {
    const term = String(value);
    for (const { token, prefix } of request) {
      if (term === token || (prefix && term.startsWith(token)) ||
          (token.length >= minTypo && term.length >= 4 && isWithinTwoEdits(token, term))) {
        vocabulary.add(term);
        alternatives.push({ token, term });
      }
    }
  }

  // A hit must cover every query token on one current or former name. Name equality
  // is also indexed. Leave filters out so the ranker and recovery see identical candidates.
  const candidates = await session.query(indexedSearchSql.companies, [
    form.normalized, JSON.stringify(alternatives), form.tokens.length,
  ]);
  return rankCompanyNames(form, readCompanies(candidates.rows), vocabulary, suffixFragment);
}

/** Use a dedicated session so every lookup sees the same catalog snapshot. */
export async function searchIndexed(session: SqlSession, input: string): Promise<SearchResult> {
  const query = classifyCompanyQuery(input);
  if (query.kind === 'blank' || query.kind === 'too-long') return query;
  if (query.kind === 'name' && (!query.form.tokens.length || isLegalSuffixOnly(query.form))) return { kind: 'name', matches: [] };

  return transaction<SearchResult>(session, async () => {
    if (query.kind === 'name') {
      const result = await retrieveNames(session, query.form);
      const fallback = result.matches.length || result.spellingSuggestion ? undefined : incompleteLegalSuffix(query.form);
      return fallback ? retrieveNames(session, fallback, true) : result;
    }
    // An exact CIN must satisfy the database constraint. Keep malformed input out of text parameters.
    if (cinShape(query.cin) === CIN_SHAPE) {
      const exactRows = await session.query(indexedSearchSql.exactCin, [query.cin]);
      const [exact] = readCompanies(exactRows.rows);
      if (exact) return { kind: 'cin', exact, suggestions: [] };
    }
    const closeRows = await session.query(indexedSearchSql.cinNeighbors, [cinNeighbors(query.cin)]);
    return { kind: 'cin', exact: null, suggestions: readCompanies(closeRows.rows).sort(compareCompanies) };
  }, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
}
