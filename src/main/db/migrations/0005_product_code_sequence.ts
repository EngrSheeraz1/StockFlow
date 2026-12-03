import type { Migration } from '../migrate'

/*
 * 0005_product_code_sequence: product codes are assigned by the app, like customer and supplier codes.
 *
 * FROZEN once shipped, like 0001–0004. Its checksum (SHA-256 of PRODUCT_CODE_SEQUENCE_SQL) is pinned below.
 *
 * Until now the operator typed the code of every product. From now on the main process takes it from the `product`
 * sequence and formats it P-001, P-002, … The change only adds that one counter row; no product is renamed and no
 * column changes, because `products.code` already has the UNIQUE (code) COLLATE NOCASE the generated codes need.
 *
 * The counter is seeded past the highest number already in use, never from the number of products: a database holding
 * P-001, P-003 and P-004 continues at P-005, so a code freed by an edit or missing from the start is never handed out
 * a second time. Codes in any other shape (TEA-01, an old hand-written code) are ignored when reading the highest
 * number, because they can never collide with a generated one.
 */
export const PRODUCT_CODE_SEQUENCE_SQL = `
INSERT INTO sequences (name, next_value)
SELECT 'product', coalesce(max(CAST(substr(code, 3) AS INTEGER)), 0) + 1
FROM products
-- LIKE is case-insensitive here, as the column itself is: 'p-007' counts as 7.
WHERE code LIKE 'P-%'
  AND substr(code, 3) <> ''
  AND substr(code, 3) NOT GLOB '*[^0-9]*'
  -- A hand-written code of absurd length would overflow the counter. Skipping it is safe: the sequence would have to
  -- count all the way up to it before the codes could ever meet, and the UNIQUE index decides the matter in any case.
  AND length(substr(code, 3)) <= 15;
`

export const productCodeSequenceMigration: Migration = Object.freeze({
  version: 5,
  name: '0005_product_code_sequence',
  // SHA-256 of PRODUCT_CODE_SEQUENCE_SQL. Pinned: never regenerate it (see migrations/index.ts).
  checksum: 'sha256:1bb3ee9cdc09bb8ad8892d257f3e3aa9ae1ffd3dd13da1a45effe75a9546fa06',
  up: (db) => db.exec(PRODUCT_CODE_SEQUENCE_SQL)
})
