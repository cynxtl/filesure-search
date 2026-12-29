REVOKE ALL ON SCHEMA filesure FROM PUBLIC;

CREATE TABLE filesure.companies (
  cin text PRIMARY KEY CHECK (cin ~ '^[A-Z][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$'),
  name text NOT NULL CHECK (btrim(name) <> ''),
  former_name text CHECK (btrim(former_name) <> ''),
  normalized_name text NOT NULL,
  normalized_former_name text,
  state text NOT NULL CHECK (btrim(state) <> ''),
  status text NOT NULL CHECK (btrim(status) <> ''),
  incorporated date NOT NULL,
  paid_up_capital_inr bigint NOT NULL CHECK (paid_up_capital_inr BETWEEN 0 AND 9007199254740991),
  CHECK ((former_name IS NULL) = (normalized_former_name IS NULL))
);

CREATE INDEX companies_normalized_name_idx ON filesure.companies (normalized_name);
CREATE INDEX companies_normalized_former_name_idx ON filesure.companies (normalized_former_name)
  WHERE normalized_former_name IS NOT NULL;

CREATE TABLE filesure.search_terms (
  term text PRIMARY KEY CHECK (term <> '')
);

CREATE INDEX search_terms_prefix_idx ON filesure.search_terms (term text_pattern_ops);

CREATE TABLE filesure.company_name_terms (
  term text NOT NULL REFERENCES filesure.search_terms (term),
  cin text NOT NULL REFERENCES filesure.companies (cin) ON DELETE CASCADE,
  field text NOT NULL CHECK (field IN ('current', 'former')),
  PRIMARY KEY (term, cin, field)
);

CREATE INDEX company_name_terms_cin_idx ON filesure.company_name_terms (cin);

CREATE ROLE filesure_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT filesure_runtime TO CURRENT_USER;
GRANT USAGE ON SCHEMA filesure TO filesure_runtime;
GRANT SELECT ON filesure.companies, filesure.search_terms, filesure.company_name_terms TO filesure_runtime;
