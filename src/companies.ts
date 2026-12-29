export interface Company {
  cin: string;
  name: string;
  formerName: string | null;
  state: string;
  incorporated: string;
  status: string;
  paidUpCapitalInr: number;
}

export interface CompanyCatalog {
  companies: Company[];
  states: string[];
  statuses: string[];
}
