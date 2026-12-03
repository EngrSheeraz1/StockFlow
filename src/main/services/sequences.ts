import type { Db } from '../db/adapter'

/**
 * The counters seeded by 0001 (plan §7.3 `sequences`), 0003 (supplier, supplier_payment) and 0005 (product). Most
 * number documents; `customer`, `supplier` and `product` number the records themselves.
 */
export type SequenceName =
  | 'invoice'
  | 'receipt'
  | 'payment'
  | 'adjustment'
  | 'customer'
  | 'supplier'
  | 'supplier_payment'
  | 'product'

/**
 * Takes the next value of a sequence inside the caller's transaction: if the document is not saved, the rollback
 * returns the value, so no number is used up.
 */
export function takeSequenceValue(db: Db, name: SequenceName): number {
  if (!db.inTransaction) throw new Error('Sequence values are taken inside a transaction.')
  const value = peekSequenceValue(db, name)
  db.run('UPDATE sequences SET next_value = next_value + 1 WHERE name = ?', [name])
  return value
}

/**
 * The value a sequence would hand out next, without taking it. For showing a number before it is used, such as the
 * code on the Add Product form; the number a record keeps is always the one its save returned.
 */
export function peekSequenceValue(db: Db, name: SequenceName): number {
  const row = db.get<{ next_value: number }>('SELECT next_value FROM sequences WHERE name = ?', [
    name
  ])
  if (row === undefined) throw new Error(`The ${name} sequence is missing.`)
  return row.next_value
}
