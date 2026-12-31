import { classifyCompanyQuery, isLegalSuffixOnly, type NameMatch } from './search.ts';

export function nameQueryGuidance(input: string): string | undefined {
  const query = classifyCompanyQuery(input);
  if (query.kind !== 'name') return undefined;
  if (isLegalSuffixOnly(query.form)) return 'Add a distinctive part of the company name before the legal suffix.';
  if (query.form.tokens.length === 1 && query.form.tokens[0].length <= 3) {
    return 'Enter more of the company name or use the full CIN.';
  }
  return undefined;
}

const legalSuffixLabel = { limited: 'Limited', 'private limited': 'Private Limited' };

export function legalSuffixMismatchNote(match?: NameMatch): string | undefined {
  const mismatch = match?.legalSuffixMismatch;
  if (!mismatch) return undefined;
  return `Searched for ${legalSuffixLabel[mismatch.requested]}. Registered as ${legalSuffixLabel[mismatch.registered]}.`;
}
