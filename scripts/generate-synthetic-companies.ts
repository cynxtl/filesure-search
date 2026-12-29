import type { Company } from '../src/companies.ts';

const sectors = ['Trading', 'Holdings', 'Infrastructure', 'Foods', 'Systems', 'Agro', 'Ventures', 'Logistics'];
const states = [['MH', 'Maharashtra'], ['DL', 'Delhi'], ['KA', 'Karnataka'], ['WB', 'West Bengal']];
const statuses = ['Active', 'Active', 'Active', 'Strike Off', 'Under Liquidation'];

// Six permuted base-26 letters plus a common prefix. Deterministic and unique for the supported sizes.
function brand(id: number): string {
  let value = (id * 325_317 + 11_733_281) % (26 ** 6);
  return 'Vela' + Array.from({ length: 6 }, () => {
    const char = String.fromCharCode(97 + value % 26);
    value = Math.floor(value / 26);
    return char;
  }).join('');
}

export function syntheticCatalog(original: readonly Company[], size: number): Company[] {
  if (!Number.isSafeInteger(size) || size < original.length || size > 100_000) {
    throw new RangeError('Expected a catalog between the original size and 100,000 rows.');
  }
  const usedCins = new Set(original.map(({ cin }) => cin));
  const companies = [...original];
  for (let i = 0; companies.length < size; i++) {
    const [code, state] = states[(i + Math.floor(i / 11)) % states.length];
    const cin = 'U87001' + code + '2022PTC' + String(i).padStart(6, '0');
    if (usedCins.has(cin)) continue;

    // Rare brands, explicitly dense two-letter spelling clusters, and common exact duplicates.
    const root = i % 5 === 0 ? brand(Math.floor(i / 5))
      : i % 5 === 1 ? 'Corvella' + String.fromCharCode(97 + i % 23, 97 + Math.floor(i / 23) % 23)
        : i % 5 === 2 ? 'Omnicrest' : 'Terranova';
    const sector = i % 3 === 0 ? 'Trading' : sectors[i % sectors.length];
    const suffix = i % 2 === 0 ? 'Private Limited' : 'Limited';
    companies.push({
      cin, name: root + ' ' + sector + ' ' + suffix,
      formerName: i % 13 === 0 ? brand(25_000 + Math.floor(i / 13)) + ' ' + sector + ' Limited' : null,
      state, status: statuses[Math.floor(i / 7) % statuses.length],
      incorporated: '2022-01-01', paidUpCapitalInr: 100_000 + i * 100,
    });
  }
  return companies;
}

export function catalogCsv(companies: readonly Company[]): string {
  const quote = (value: string | number | null) => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  return [
    'company_number,name,old_name,state,incorporated,status,paid_up_capital_inr',
    ...companies.map((company) => [
      company.cin, company.name, company.formerName, company.state, company.incorporated, company.status,
      company.paidUpCapitalInr,
    ].map(quote).join(',')),
  ].join('\n') + '\n';
}
