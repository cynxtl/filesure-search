CREATE FUNCTION filesure.term_deletion_keys(word text)
RETURNS TABLE (key text)
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT word
  UNION
  SELECT left(word, i - 1) || substr(word, i + 1)
  FROM generate_series(1, char_length(word)) AS i
  UNION
  SELECT left(word, i - 1) || substr(word, i + 1, j - i - 1) || substr(word, j + 1)
  FROM generate_series(1, char_length(word)) AS i
  CROSS JOIN LATERAL generate_series(i + 1, char_length(word)) AS j;
$$;

CREATE TABLE filesure.search_term_keys (
  key text NOT NULL,
  term text NOT NULL REFERENCES filesure.search_terms (term) ON DELETE CASCADE,
  PRIMARY KEY (key, term)
);
CREATE INDEX search_term_keys_term_idx ON filesure.search_term_keys (term);

CREATE FUNCTION filesure.index_inserted_terms()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  INSERT INTO filesure.search_term_keys (key, term)
  SELECT keys.key, incoming.term
  FROM inserted_terms AS incoming
  CROSS JOIN LATERAL filesure.term_deletion_keys(incoming.term) AS keys
  WHERE char_length(incoming.term) >= 2;
  RETURN NULL;
END;
$$;

CREATE TRIGGER index_inserted_search_terms
AFTER INSERT ON filesure.search_terms
REFERENCING NEW TABLE AS inserted_terms
FOR EACH STATEMENT EXECUTE FUNCTION filesure.index_inserted_terms();

INSERT INTO filesure.search_term_keys (key, term)
SELECT keys.key, terms.term
FROM filesure.search_terms AS terms
CROSS JOIN LATERAL filesure.term_deletion_keys(terms.term) AS keys
WHERE char_length(terms.term) >= 2;

GRANT SELECT ON filesure.search_term_keys TO filesure_runtime;
