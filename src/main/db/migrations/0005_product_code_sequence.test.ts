import { existsSync, readdirSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { backupFolder } from '../../data-paths'
import { createProduct, nextProductCode } from '../../services/products.service'
import type { Db } from '../adapter'
import { openDatabase, readUserVersion } from '../connection'
import { initializeDatabase } from '../index'
import {
  createSchemaDatabase,
  createTempDir,
  insertRow,
  rows,
  sqlChecksum,
  testContext,
  type TempDir
} from '../test-utils'
import { invoiceBusinessSalesmanSnapshotMigration } from './0004_invoice_business_salesman_snapshot'
import {
  PRODUCT_CODE_SEQUENCE_SQL,
  productCodeSequenceMigration
} from './0005_product_code_sequence'
import { migrations } from './index'

const SCHEMA_FOUR = migrations.slice(0, 4)

let temp: TempDir

beforeEach(() => {
  temp = createTempDir()
})

afterEach(() => {
  temp.remove()
})

/** A schema 4 database (0001–0004) holding one product for each code, closed, as the app left it before 0005. */
async function schemaFourDatabase(codes: readonly string[]): Promise<void> {
  const db = await initializeDatabase(testContext(temp, { migrations: SCHEMA_FOUR }))
  try {
    for (const code of codes) {
      const id = insertRow(db, 'products', { code, name: `Product ${code}` })
      insertRow(db, 'product_units', rows.unit(id))
    }
  } finally {
    db.close()
  }
}

/** Opens the database the way the app does at launch, migrating it to the latest schema. */
async function launch(): Promise<Db> {
  return temp.track(await initializeDatabase(testContext(temp)))
}

/** The number the next product takes. */
function counter(db: Db): number {
  return db.get<{ next_value: number }>("SELECT next_value FROM sequences WHERE name = 'product'")!
    .next_value
}

function addProduct(db: Db): string {
  return createProduct(db, {
    name: 'New product',
    companyId: null,
    packingLabel: null,
    lowStockThresholdBase: 0,
    currencyMinorDigits: 2,
    units: [
      {
        id: null,
        name: 'Piece',
        baseQty: 1,
        isBase: true,
        canSell: true,
        canPurchase: true,
        wholesalePriceMinor: null,
        retailPriceMinor: null,
        defaultCostMinor: null,
        isActive: true
      }
    ]
  }).code
}

const productRows = (db: Db): unknown[] =>
  db.all('SELECT id, code, name, is_active FROM products ORDER BY id')

describe('0005_product_code_sequence: definition', () => {
  it('is schema version 5, registered after 0004', () => {
    expect(productCodeSequenceMigration.version).toBe(5)
    expect(productCodeSequenceMigration.name).toBe('0005_product_code_sequence')
    expect(migrations[3]).toBe(invoiceBusinessSalesmanSnapshotMigration)
    expect(migrations[4]).toBe(productCodeSequenceMigration)
  })

  it('pins the SHA-256 checksum of its SQL script, with LF line endings and no floating-point types', () => {
    expect(productCodeSequenceMigration.checksum).toBe(sqlChecksum(PRODUCT_CODE_SEQUENCE_SQL))
    expect(PRODUCT_CODE_SEQUENCE_SQL).not.toContain('\r')
    expect(PRODUCT_CODE_SEQUENCE_SQL).not.toMatch(/\b(REAL|FLOAT|DOUBLE|NUMERIC|DECIMAL)\b/i)
  })

  it('only adds the product counter: no table, column or product is created, changed or removed', () => {
    const sql = PRODUCT_CODE_SEQUENCE_SQL
    expect(sql).not.toMatch(/\b(DROP|RENAME|ALTER|CREATE)\b/i)
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i)
    expect(sql).not.toMatch(/\bUPDATE\s+\w+\s+SET\b/i)
    expect([...sql.matchAll(/INSERT INTO (\w+)/g)].map((m) => m[1])).toEqual(['sequences'])
  })
})

describe('0005_product_code_sequence: upgrading a schema 4 database', () => {
  it('starts a new database at P-001', async () => {
    const db = await createSchemaDatabase(temp)
    expect(readUserVersion(db)).toBe(5)
    expect(counter(db)).toBe(1)
    expect(nextProductCode(db)).toBe('P-001')
    expect(addProduct(db)).toBe('P-001')
  })

  it('continues after the highest code in use and leaves gaps unfilled: P-001, P-003, P-004 → P-005', async () => {
    await schemaFourDatabase(['P-001', 'P-003', 'P-004'])
    const before = openDatabase(testContext(temp).paths.databaseFile)
    const productsBefore = productRows(before)
    before.close()

    const ctx = testContext(temp)
    const db = temp.track(await initializeDatabase(ctx))
    expect(readUserVersion(db)).toBe(5)
    expect(counter(db)).toBe(5)
    // Every existing product keeps its code exactly as it was.
    expect(productRows(db)).toEqual(productsBefore)
    expect(addProduct(db)).toBe('P-005')
    expect(addProduct(db)).toBe('P-006')
    // The upgrade went through the usual verified pre-migration backup.
    const folder = backupFolder(ctx.paths, 'pre-migration')
    expect(readdirSync(folder).filter((name) => name.endsWith('.db'))).toHaveLength(1)
  })

  it('reads codes in any letter case and with any number of leading zeros', async () => {
    await schemaFourDatabase(['p-010', 'P-0007', 'P-2'])
    const db = await launch()
    expect(counter(db)).toBe(11)
    expect(addProduct(db)).toBe('P-011')
  })

  it('ignores codes in any other shape, which can never collide with a generated one', async () => {
    // Read as numbers, each of these would push the counter past 4.
    await schemaFourDatabase(['P-003', 'TEA-900', 'P-12A', 'PX-500', 'P-9.5', 'P- 77', 'P-'])
    const db = await launch()
    expect(counter(db)).toBe(4)
    expect(addProduct(db)).toBe('P-004')
  })

  it('starts at P-001 when no existing code is in the P-number shape', async () => {
    await schemaFourDatabase(['TEA-01', 'SUG-01', 'RICE_5'])
    const db = await launch()
    expect(counter(db)).toBe(1)
    expect(addProduct(db)).toBe('P-001')
  })

  it('skips an absurdly long number instead of overflowing the counter', async () => {
    await schemaFourDatabase(['P-0042', `P-${'9'.repeat(25)}`])
    const db = await launch()
    expect(counter(db)).toBe(43)
    expect(addProduct(db)).toBe('P-043')
  })

  it('is idempotent: a second launch changes nothing, makes no second backup, and the count carries on', async () => {
    await schemaFourDatabase(['P-001', 'P-003', 'P-004'])
    const first = await initializeDatabase(testContext(temp))
    expect(addProduct(first)).toBe('P-005')
    first.close()

    const ctx = testContext(temp)
    const db = temp.track(await initializeDatabase(ctx))
    expect(readUserVersion(db)).toBe(5)
    expect(counter(db)).toBe(6)
    expect(nextProductCode(db)).toBe('P-006')
    expect(ctx.log.entries.map((entry) => entry.message)).not.toContain('[migrate] schema migrated')
    const folder = backupFolder(ctx.paths, 'pre-migration')
    expect(
      existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.db')) : []
    ).toHaveLength(1)
  })

  it('applies atomically: a failure leaves schema 4 exactly as it was', async () => {
    await schemaFourDatabase(['P-001', 'P-002'])
    const raw = openDatabase(testContext(temp).paths.databaseFile)
    // A product counter that is already there makes 0005's INSERT fail.
    raw.run("INSERT INTO sequences (name, next_value) VALUES ('product', 900)")
    const sequencesBefore = raw.all('SELECT name, next_value FROM sequences ORDER BY name')
    raw.close()

    await expect(initializeDatabase(testContext(temp))).rejects.toMatchObject({
      code: 'MIGRATION_FAILED',
      version: 5
    })
    const db = temp.track(openDatabase(testContext(temp).paths.databaseFile))
    expect(readUserVersion(db)).toBe(4)
    expect(db.all('SELECT name, next_value FROM sequences ORDER BY name')).toEqual(sequencesBefore)
  })
})
