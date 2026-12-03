import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Customer } from '@shared/customers'
import type { InvoiceCreateInput, InvoiceLineInput } from '@shared/invoices'
import type { Product, ProductUnitInput } from '@shared/products'
import type { CustomerStatement, StatementInput, SupplierStatement } from '@shared/statements'
import type { Supplier } from '@shared/suppliers'
import type { Db } from '../db/adapter'
import { createSchemaDatabase, createTempDir, insertRow, type TempDir } from '../db/test-utils'
import { AppFailure } from '../errors'
import { createCustomer, adjustCustomerBalance } from './customers.service'
import { voidInvoice } from './invoice-void.service'
import { createInvoice } from './invoices.service'
import { createPayment, voidPayment } from './payments.service'
import { createProduct } from './products.service'
import { STATEMENT_ID_BATCH, customerStatement, supplierStatement } from './statements.service'
import { adjustSupplierBalance, createSupplier } from './suppliers.service'
import { createSupplierPayment, voidSupplierPayment } from './supplier-payments.service'
import { receiveStock, voidReceipt } from './stock.service'
import { updateSettings } from './settings.service'

/*
 * Statements are read-only: every figure comes from the account's own ledger. Test data lives only in temporary
 * databases. The clock is fixed, because voids are dated on the day they are recorded.
 */

const NOW = new Date(2026, 8, 25, 10, 0, 0)
const PERIOD = { dateFrom: '2026-09-05', dateTo: '2026-09-20' }

let temp: TempDir
let db: Db
let requests: number
/** Piece (base, Pc, retail 110) and Box of 24 (retail 2,400); cost 100 per piece. */
let tea: Product
/** Kg (base, retail 160). */
let sugar: Product
let ali: Customer
let walkInId: number
let abc: Supplier

beforeEach(async () => {
  temp = createTempDir()
  db = await createSchemaDatabase(temp)
  requests = 0
  tea = createProduct(db, {
    name: 'Tea 950g',
    companyId: null,
    packingLabel: '1*12*18',
    lowStockThresholdBase: 0,
    currencyMinorDigits: 2,
    units: [
      unit({ name: 'Piece', retailPriceMinor: 11_000 }),
      unit({ name: 'Box', baseQty: 24, isBase: false, retailPriceMinor: 240_000 })
    ]
  })
  sugar = createProduct(db, {
    name: 'Sugar',
    companyId: null,
    packingLabel: null,
    lowStockThresholdBase: 0,
    currencyMinorDigits: 2,
    units: [unit({ name: 'Kg', retailPriceMinor: 16_000 })]
  })
  ali = createCustomer(
    db,
    {
      name: 'Ahmad Traders',
      shopName: 'Ahmad Kiryana',
      phone: '0300-1234567',
      address: 'Main Bazar',
      city: 'Lahore',
      notes: null,
      opening: { side: 'DUE', amountMinor: 100_000, date: '2026-09-01' },
      currencyMinorDigits: 2
    },
    NOW
  )
  walkInId = db.get<{ id: number }>("SELECT id FROM customers WHERE code = 'C-00001'")!.id
  abc = createSupplier(
    db,
    {
      name: 'ABC Distributors',
      contactPerson: 'Bilal Khan',
      phone: '0321-7654321',
      address: 'Wholesale Market',
      city: 'Karachi',
      notes: null,
      opening: { side: 'DUE', amountMinor: 500_000, date: '2026-09-01' },
      currencyMinorDigits: 2
    },
    NOW
  )
})

afterEach(() => {
  temp.remove()
})

// --- Fixtures ---------------------------------------------------------------------------------------------------

function unit(overrides: Partial<ProductUnitInput>): ProductUnitInput {
  return {
    id: null,
    name: 'Piece',
    baseQty: 1,
    isBase: true,
    canSell: true,
    canPurchase: true,
    wholesalePriceMinor: null,
    retailPriceMinor: null,
    defaultCostMinor: null,
    isActive: true,
    ...overrides
  }
}

function unitId(product: Product, name: string): number {
  return product.units.find((item) => item.name === name)!.id
}

function nextRequestId(): string {
  requests++
  return `request-${String(requests).padStart(4, '0')}`
}

/** Stock to sell: 20 Box of tea and 200 Kg of sugar, received before the period. */
function receiveStockIn(date = '2026-09-01'): void {
  receiveStock(
    db,
    {
      requestId: nextRequestId(),
      receiptDate: date,
      supplierName: null,
      reference: null,
      note: null,
      currencyMinorDigits: 2,
      lines: [
        { productId: tea.id, unitId: unitId(tea, 'Box'), quantity: 20, unitCostMinor: 200_000 },
        { productId: sugar.id, unitId: unitId(sugar, 'Kg'), quantity: 200, unitCostMinor: 12_000 }
      ]
    },
    NOW
  )
}

function sugarLine(kg: number, overrides: Partial<InvoiceLineInput> = {}): InvoiceLineInput {
  return {
    productId: sugar.id,
    quantities: [
      { unitId: unitId(sugar, 'Kg'), quantity: kg, unitPriceMinor: 16_000, priceOverride: false }
    ],
    freeQuantities: [],
    discount: null,
    schemeMinor: 0,
    ...overrides
  }
}

function postInvoice(overrides: Partial<InvoiceCreateInput> = {}): { id: number; no: string } {
  const saved = createInvoice(
    db,
    {
      requestId: nextRequestId(),
      invoiceDate: '2026-09-05',
      customerId: ali.id,
      priceTier: 'RETAIL',
      biltyNo: null,
      transportName: null,
      addaName: null,
      checkedBy: null,
      lines: [sugarLine(10)],
      extraDiscountMinor: 0,
      freightMinor: 0,
      receivedMinor: 0,
      paymentMethod: null,
      paymentReference: null,
      currencyMinorDigits: 2,
      ...overrides
    },
    NOW
  )
  return { id: saved.id, no: saved.invoiceNo }
}

function pay(amountMinor: number, paymentDate: string, method: 'CASH' | 'BANK' = 'CASH'): number {
  return createPayment(
    db,
    {
      requestId: nextRequestId(),
      customerId: ali.id,
      paymentDate,
      amountMinor,
      method,
      reference: null,
      note: null,
      currencyMinorDigits: 2
    },
    NOW
  ).id
}

/** A receipt from ABC Distributors, optionally paying part of it at once. */
function purchase(options: {
  date: string
  boxes: number
  unitCostMinor?: number
  billNo?: string | null
  reference?: string | null
  paidNowMinor?: number
}): { id: number; no: string } {
  const saved = receiveStock(
    db,
    {
      requestId: nextRequestId(),
      receiptDate: options.date,
      supplierId: abc.id,
      supplierName: null,
      supplierBillNo: options.billNo ?? 'ABC-101',
      reference: options.reference ?? 'Truck 7',
      note: null,
      currencyMinorDigits: 2,
      paidNow:
        options.paidNowMinor === undefined
          ? null
          : { amountMinor: options.paidNowMinor, method: 'CASH', reference: null },
      lines: [
        {
          productId: tea.id,
          unitId: unitId(tea, 'Box'),
          quantity: options.boxes,
          unitCostMinor: options.unitCostMinor ?? 200_000
        }
      ]
    },
    NOW
  )
  return { id: saved.id, no: saved.receiptNo }
}

function paySupplier(amountMinor: number, paymentDate: string): number {
  return createSupplierPayment(
    db,
    {
      requestId: nextRequestId(),
      supplierId: abc.id,
      paymentDate,
      amountMinor,
      method: 'BANK',
      reference: null,
      note: null,
      currencyMinorDigits: 2
    },
    NOW
  ).id
}

function customerFor(input: Partial<StatementInput> = {}): CustomerStatement {
  return customerStatement(db, { accountId: ali.id, ...PERIOD, mode: 'COMPACT', ...input }, NOW)
}

function supplierFor(input: Partial<StatementInput> = {}): SupplierStatement {
  return supplierStatement(db, { accountId: abc.id, ...PERIOD, mode: 'COMPACT', ...input }, NOW)
}

/** The rows as (date, type, debit, credit, balance), the way the statement prints them. */
function lines(statement: {
  rows: readonly {
    entryDate: string
    type: string
    amountMinor: number
    runningBalanceMinor: number
  }[]
}): unknown[] {
  return statement.rows.map((row) => [
    row.entryDate,
    row.type,
    row.amountMinor > 0 ? row.amountMinor : null,
    row.amountMinor < 0 ? -row.amountMinor : null,
    row.runningBalanceMinor
  ])
}

/** Proves the arithmetic of every statement: closing = opening + movements = the last running balance. */
function assertBalances(statement: CustomerStatement | SupplierStatement): void {
  const { openingMinor, chargesMinor, paymentsMinor, otherMinor, closingMinor } = statement.totals
  const movements = statement.rows.reduce((sum, row) => sum + row.amountMinor, 0)
  expect(closingMinor).toBe(openingMinor + movements)
  expect(closingMinor).toBe(openingMinor + chargesMinor - paymentsMinor + otherMinor)
  if (statement.rows.length > 0) {
    expect(statement.rows[statement.rows.length - 1].runningBalanceMinor).toBe(closingMinor)
    expect(statement.rows[0].runningBalanceMinor).toBe(openingMinor + statement.rows[0].amountMinor)
  }
}

// --- Customer -------------------------------------------------------------------------------------------------

describe('customerStatement: the account and the period', () => {
  it('carries the account, the current shop identity, the period and the currency', () => {
    updateSettings(db, {
      'business.name': 'Iftikhar and Arshad Traders',
      'business.address': 'Shop 12, Main Bazar, Mingora',
      'salesman.name': 'Mansoor Iqbal'
    })
    const statement = customerFor()
    expect(statement).toMatchObject({
      kind: 'CUSTOMER',
      mode: 'COMPACT',
      dateFrom: '2026-09-05',
      dateTo: '2026-09-20',
      generatedOn: '2026-09-25',
      account: {
        id: ali.id,
        name: 'Ahmad Traders',
        subtitle: 'Ahmad Kiryana',
        phone: '0300-1234567',
        address: 'Main Bazar',
        city: 'Lahore'
      },
      business: {
        shopName: 'Iftikhar and Arshad Traders',
        shopAddress: 'Shop 12, Main Bazar, Mingora',
        salesmanName: 'Mansoor Iqbal'
      },
      currency: { code: 'PKR', symbol: 'Rs', minorDigits: 2 },
      documentKey: `CUSTOMER:${ali.id}:2026-09-05:2026-09-20:COMPACT`,
      pdfFileName: 'Customer-Statement-Ahmad-Traders-2026-09-05-to-2026-09-20.pdf'
    })
  })

  it('opens with the balance before the first day and leaves earlier entries out', () => {
    // The opening balance of the account is dated 1 Sep, before the period.
    const statement = customerFor()
    expect(statement.totals.openingMinor).toBe(100_000)
    expect(statement.rows).toEqual([])
    expect(statement.totals.closingMinor).toBe(100_000)
    assertBalances(statement)
  })

  it('shows an empty period as opening = closing, with no rows', () => {
    receiveStockIn()
    postInvoice({ invoiceDate: '2026-09-02', lines: [sugarLine(1)] })
    const statement = customerFor({ dateFrom: '2026-09-10', dateTo: '2026-09-12' })
    expect(statement.rows).toEqual([])
    expect(statement.totals.openingMinor).toBe(116_000)
    expect(statement.totals.closingMinor).toBe(116_000)
    expect(statement.totals).toMatchObject({ chargesMinor: 0, paymentsMinor: 0, otherMinor: 0 })
    assertBalances(statement)
  })

  it('includes an entry dated exactly on the first and on the last day, and excludes the days around them', () => {
    receiveStockIn()
    postInvoice({ invoiceDate: '2026-09-04', lines: [sugarLine(1)] }) // before
    postInvoice({ invoiceDate: '2026-09-05', lines: [sugarLine(2)] }) // first day
    postInvoice({ invoiceDate: '2026-09-20', lines: [sugarLine(3)] }) // last day
    postInvoice({ invoiceDate: '2026-09-21', lines: [sugarLine(4)] }) // after
    const statement = customerFor()
    expect(statement.rows.map((row) => [row.entryDate, row.amountMinor])).toEqual([
      ['2026-09-05', 32_000],
      ['2026-09-20', 48_000]
    ])
    expect(statement.totals.openingMinor).toBe(116_000)
    assertBalances(statement)
  })

  it('keeps several entries of one day in ledger order, and orders back-dated entries by their date', () => {
    receiveStockIn()
    postInvoice({ invoiceDate: '2026-09-10', lines: [sugarLine(1)] })
    pay(5_000, '2026-09-10', 'CASH')
    pay(3_000, '2026-09-10', 'BANK')
    // A row written later but dated earlier belongs where its date says (the ledger is read by date, then id).
    insertRow(db, 'customer_ledger', {
      customer_id: ali.id,
      entry_date: '2026-09-06',
      type: 'ADJUSTMENT',
      amount_minor: 1_000,
      note: 'Back-dated correction'
    })
    const statement = customerFor()
    expect(lines(statement)).toEqual([
      ['2026-09-06', 'ADJUSTMENT', 1_000, null, 101_000],
      ['2026-09-10', 'INVOICE', 16_000, null, 117_000],
      ['2026-09-10', 'PAYMENT', null, 5_000, 112_000],
      ['2026-09-10', 'PAYMENT', null, 3_000, 109_000]
    ])
    assertBalances(statement)
  })

  it('shows invoices, payments, voids and adjustments with their references and reasons', () => {
    receiveStockIn()
    const invoice = postInvoice({ invoiceDate: '2026-09-05', lines: [sugarLine(10)] })
    const paymentId = pay(20_000, '2026-09-10', 'BANK')
    adjustCustomerBalance(
      db,
      {
        customerId: ali.id,
        entryDate: '2026-09-12',
        direction: 'INCREASE',
        amountMinor: 2_000,
        reason: 'Agreed price difference',
        currencyMinorDigits: 2
      },
      NOW
    )
    // Both voids are recorded today (25 Sep), so they belong to that day, not to the document's own date.
    voidPayment(db, { id: paymentId, reason: 'Cheque bounced' }, NOW)
    voidInvoice(db, { id: invoice.id, reason: 'Wrong customer', moneyReturned: false }, NOW)

    const inPeriod = customerFor()
    expect(
      inPeriod.rows.map((row) => [row.entryDate, row.type, row.invoiceNo, row.paymentNo])
    ).toEqual([
      ['2026-09-05', 'INVOICE', invoice.no, null],
      ['2026-09-10', 'PAYMENT', null, 'RCP-000001'],
      ['2026-09-12', 'ADJUSTMENT', null, null]
    ])
    expect(inPeriod.rows[2].note).toBe('Agreed price difference')
    expect(inPeriod.rows[1].paymentMethod).toBe('BANK')
    // The payment and the invoice were voided later: their rows say so; the reversals are rows of their own day.
    expect(inPeriod.rows[1].paymentStatus).toBe('VOID')
    expect(inPeriod.rows.map((row) => row.voided)).toEqual([true, true, false])
    expect(inPeriod.totals).toMatchObject({
      openingMinor: 100_000,
      chargesMinor: 160_000,
      paymentsMinor: 20_000,
      otherMinor: 2_000,
      closingMinor: 242_000
    })
    assertBalances(inPeriod)

    // The voids fall in the period that holds the day they were recorded.
    const later = customerFor({ dateFrom: '2026-09-21', dateTo: '2026-09-30' })
    expect(lines(later)).toEqual([
      ['2026-09-25', 'PAYMENT_VOID', 20_000, null, 262_000],
      ['2026-09-25', 'INVOICE_VOID', null, 160_000, 102_000]
    ])
    expect(later.rows[0].note).toBe('Cheque bounced')
    // A reversal is not itself void: only the payment and invoice it reverses are marked.
    expect(later.rows.map((row) => row.voided)).toEqual([false, false])
    expect(later.totals).toMatchObject({
      openingMinor: 242_000,
      chargesMinor: 0,
      paymentsMinor: 0,
      otherMinor: -140_000,
      closingMinor: 102_000
    })
    assertBalances(later)
  })

  it('states the walk-in customer account, which settles to zero', () => {
    receiveStockIn()
    createInvoice(
      db,
      {
        requestId: nextRequestId(),
        invoiceDate: '2026-09-08',
        customerId: walkInId,
        priceTier: 'RETAIL',
        biltyNo: null,
        transportName: null,
        addaName: null,
        checkedBy: null,
        lines: [sugarLine(2)],
        extraDiscountMinor: 0,
        freightMinor: 0,
        receivedMinor: 32_000,
        paymentMethod: 'CASH',
        paymentReference: null,
        currencyMinorDigits: 2
      },
      NOW
    )
    const statement = customerStatement(
      db,
      { accountId: walkInId, ...PERIOD, mode: 'COMPACT' },
      NOW
    )
    expect(statement.account).toMatchObject({ name: 'Cash / Walk-in' })
    expect(lines(statement)).toEqual([
      ['2026-09-08', 'INVOICE', 32_000, null, 32_000],
      ['2026-09-08', 'PAYMENT', null, 32_000, 0]
    ])
    expect(statement.totals).toMatchObject({ openingMinor: 0, closingMinor: 0 })
    assertBalances(statement)
  })

  it('refuses an unknown customer and an invalid period', () => {
    expect(() =>
      customerStatement(db, { accountId: 9_999, ...PERIOD, mode: 'COMPACT' }, NOW)
    ).toThrow(AppFailure)
    expect(() =>
      customerStatement(
        db,
        { accountId: ali.id, dateFrom: '2026-09-20', dateTo: '2026-09-05', mode: 'COMPACT' },
        NOW
      )
    ).toThrow(AppFailure)
    expect(() => customerStatement(db, { accountId: ali.id, ...PERIOD }, NOW)).toThrow(AppFailure)
  })

  it('writes nothing', () => {
    receiveStockIn()
    postInvoice()
    const before = db.get<{ n: number }>('SELECT total_changes() AS n')!.n
    customerFor({ mode: 'DETAILED' })
    expect(db.get<{ n: number }>('SELECT total_changes() AS n')!.n).toBe(before)
  })
})

// --- Supplier -------------------------------------------------------------------------------------------------

describe('supplierStatement', () => {
  it('carries the supplier, its contact details and the period', () => {
    const statement = supplierFor()
    expect(statement).toMatchObject({
      kind: 'SUPPLIER',
      account: {
        name: 'ABC Distributors',
        subtitle: 'Bilal Khan',
        phone: '0321-7654321',
        address: 'Wholesale Market',
        city: 'Karachi'
      },
      documentKey: `SUPPLIER:${abc.id}:2026-09-05:2026-09-20:COMPACT`,
      pdfFileName: 'Supplier-Statement-ABC-Distributors-2026-09-05-to-2026-09-20.pdf'
    })
    expect(statement.totals.openingMinor).toBe(500_000)
  })

  it('shows purchases, the payment made with a receipt, a later payment and an adjustment', () => {
    const receipt = purchase({ date: '2026-09-06', boxes: 3, paidNowMinor: 100_000 })
    paySupplier(200_000, '2026-09-12')
    adjustSupplierBalance(
      db,
      {
        supplierId: abc.id,
        entryDate: '2026-09-15',
        direction: 'DECREASE',
        amountMinor: 50_000,
        reason: 'Damaged goods credit',
        currencyMinorDigits: 2
      },
      NOW
    )
    const statement = supplierFor()
    expect(lines(statement)).toEqual([
      ['2026-09-06', 'PURCHASE', 600_000, null, 1_100_000],
      ['2026-09-06', 'PAYMENT', null, 100_000, 1_000_000],
      ['2026-09-12', 'PAYMENT', null, 200_000, 800_000],
      ['2026-09-15', 'ADJUSTMENT', null, 50_000, 750_000]
    ])
    expect(statement.rows[0]).toMatchObject({ receiptNo: receipt.no, supplierBillNo: 'ABC-101' })
    expect(statement.rows[1]).toMatchObject({ paymentNo: 'SPAY-000001', paymentMethod: 'CASH' })
    expect(statement.rows[2]).toMatchObject({ paymentNo: 'SPAY-000002', paymentMethod: 'BANK' })
    expect(statement.rows[3].note).toBe('Damaged goods credit')
    expect(statement.totals).toMatchObject({
      openingMinor: 500_000,
      chargesMinor: 600_000,
      paymentsMinor: 300_000,
      otherMinor: -50_000,
      closingMinor: 750_000
    })
    assertBalances(statement)
  })

  it('records a voided purchase and a voided payment on the day they were voided', () => {
    const receipt = purchase({ date: '2026-09-06', boxes: 2, paidNowMinor: 50_000 })
    const paymentId = paySupplier(100_000, '2026-09-08')
    voidSupplierPayment(db, { id: paymentId, reason: 'Paid twice' }, NOW)
    voidReceipt(db, { id: receipt.id, reason: 'Goods returned' }, NOW)
    const later = supplierFor({ dateFrom: '2026-09-21', dateTo: '2026-09-30' })
    expect(lines(later)).toEqual([
      ['2026-09-25', 'PAYMENT_VOID', 100_000, null, 850_000],
      ['2026-09-25', 'PURCHASE_VOID', null, 400_000, 450_000]
    ])
    expect(later.rows[1].receiptNo).toBe(receipt.no)
    expect(later.rows.map((row) => row.voided)).toEqual([false, false])
    // The purchase and the payment it reverses are marked in their own period.
    expect(
      supplierFor()
        .rows.filter((row) => row.voided)
        .map((row) => row.type)
    ).toEqual(['PURCHASE', 'PAYMENT'])
    expect(later.totals).toMatchObject({ openingMinor: 750_000, closingMinor: 450_000 })
    assertBalances(later)
  })

  it('states an opening advance, a closing advance and a settled account', () => {
    const advance = createSupplier(
      db,
      {
        name: 'Prepaid Supplies',
        contactPerson: null,
        phone: null,
        address: null,
        city: null,
        notes: null,
        opening: { side: 'ADVANCE', amountMinor: 75_000, date: '2026-09-01' },
        currencyMinorDigits: 2
      },
      NOW
    )
    const opening = supplierStatement(
      db,
      { accountId: advance.id, ...PERIOD, mode: 'COMPACT' },
      NOW
    )
    expect(opening.totals).toMatchObject({ openingMinor: -75_000, closingMinor: -75_000 })

    // Paying more than is owed leaves the shop in advance with the supplier.
    createSupplierPayment(
      db,
      {
        requestId: nextRequestId(),
        supplierId: advance.id,
        paymentDate: '2026-09-10',
        amountMinor: 25_000,
        method: 'CASH',
        reference: null,
        note: null,
        currencyMinorDigits: 2
      },
      NOW
    )
    const paid = supplierStatement(db, { accountId: advance.id, ...PERIOD, mode: 'COMPACT' }, NOW)
    expect(paid.totals.closingMinor).toBe(-100_000)
    assertBalances(paid)

    // A supplier that owes nothing is settled: zero, with no rows.
    const settled = createSupplier(
      db,
      {
        name: 'Nil Traders',
        contactPerson: null,
        phone: null,
        address: null,
        city: null,
        notes: null,
        opening: null,
        currencyMinorDigits: 2
      },
      NOW
    )
    const none = supplierStatement(db, { accountId: settled.id, ...PERIOD, mode: 'COMPACT' }, NOW)
    expect(none.totals).toMatchObject({ openingMinor: 0, closingMinor: 0 })
    expect(none.rows).toEqual([])
  })

  it('keeps several entries of one day in ledger order', () => {
    purchase({ date: '2026-09-09', boxes: 1, paidNowMinor: 20_000 })
    paySupplier(30_000, '2026-09-09')
    const statement = supplierFor()
    expect(lines(statement)).toEqual([
      ['2026-09-09', 'PURCHASE', 200_000, null, 700_000],
      ['2026-09-09', 'PAYMENT', null, 20_000, 680_000],
      ['2026-09-09', 'PAYMENT', null, 30_000, 650_000]
    ])
    assertBalances(statement)
  })

  it('refuses an unknown supplier', () => {
    expect(() =>
      supplierStatement(db, { accountId: 9_999, ...PERIOD, mode: 'COMPACT' }, NOW)
    ).toThrow(AppFailure)
  })
})

// --- Detailed mode --------------------------------------------------------------------------------------------

describe('the Detailed statement', () => {
  it('puts each invoice line under its invoice row, with quantities, prices and totals', () => {
    receiveStockIn()
    const invoice = postInvoice({
      invoiceDate: '2026-09-07',
      lines: [
        {
          productId: tea.id,
          quantities: [
            {
              unitId: unitId(tea, 'Box'),
              quantity: 2,
              unitPriceMinor: 240_000,
              priceOverride: false
            },
            {
              unitId: unitId(tea, 'Piece'),
              quantity: 5,
              unitPriceMinor: 11_000,
              priceOverride: false
            }
          ],
          freeQuantities: [{ unitId: unitId(tea, 'Piece'), quantity: 3 }],
          discount: { type: 'PERCENT', bps: 500 },
          schemeMinor: 10_000
        },
        sugarLine(10)
      ],
      extraDiscountMinor: 3_250,
      freightMinor: 20_000
    })
    const statement = customerFor({ mode: 'DETAILED' })
    const row = statement.rows.find((item) => item.invoiceNo === invoice.no)!
    expect(row.document).not.toBeNull()
    expect(row.document!.lines).toEqual([
      {
        productName: 'Tea 950g',
        quantityText: '2 Box + 5 Piece',
        unitAmountsMinor: [240_000, 11_000],
        lineAmountMinor: 498_250
      },
      {
        productName: 'Sugar',
        quantityText: '10 Kg',
        unitAmountsMinor: [16_000],
        lineAmountMinor: 160_000
      }
    ])
    expect(row.document).toMatchObject({
      netMinor: 655_000,
      discountMinor: 30_000,
      schemeMinor: 10_000,
      freightMinor: 20_000,
      totalMinor: 675_000
    })
    expect(row.voided).toBe(false)
    expect(statement.documentCount).toBe(1)
  })

  it('leaves out a discount, scheme or freight that is zero', () => {
    receiveStockIn()
    postInvoice({ invoiceDate: '2026-09-07', lines: [sugarLine(4)] })
    const row = customerFor({ mode: 'DETAILED' }).rows[0]
    expect(row.document).toMatchObject({
      netMinor: 64_000,
      totalMinor: 64_000,
      discountMinor: null,
      schemeMinor: null,
      freightMinor: null
    })
  })

  it('marks an invoice that has since been voided, and keeps payments and adjustments as single rows', () => {
    receiveStockIn()
    const invoice = postInvoice({ invoiceDate: '2026-09-07', lines: [sugarLine(4)] })
    pay(10_000, '2026-09-09')
    voidInvoice(db, { id: invoice.id, reason: 'Wrong customer', moneyReturned: false }, NOW)
    const statement = customerFor({ mode: 'DETAILED' })
    expect(statement.rows[0].voided).toBe(true)
    expect(statement.rows[0].document?.lines).toHaveLength(1)
    expect(statement.rows[1].type).toBe('PAYMENT')
    expect(statement.rows[1].document).toBeNull()
  })

  it('puts each receipt line under its purchase row, with the bill number, reference and total', () => {
    const receipt = purchase({
      date: '2026-09-06',
      boxes: 3,
      unitCostMinor: 210_000,
      billNo: 'ABC-909',
      reference: 'Truck 12'
    })
    const statement = supplierFor({ mode: 'DETAILED' })
    const row = statement.rows.find((item) => item.receiptNo === receipt.no)!
    expect(row.document).toMatchObject({
      lines: [
        {
          productName: 'Tea 950g',
          quantityText: '3 Box',
          unitAmountsMinor: [210_000],
          lineAmountMinor: 630_000
        }
      ],
      netMinor: 630_000,
      totalMinor: 630_000,
      billNo: 'ABC-909',
      reference: 'Truck 12'
    })
    expect(row.voided).toBe(false)
    expect(statement.documentCount).toBe(1)
  })

  it('marks a receipt that has since been voided, and leaves supplier payments as single rows', () => {
    const receipt = purchase({ date: '2026-09-06', boxes: 1, paidNowMinor: 10_000 })
    voidReceipt(db, { id: receipt.id, reason: 'Goods returned' }, NOW)
    const statement = supplierFor({ mode: 'DETAILED' })
    expect(statement.rows[0].voided).toBe(true)
    expect(statement.rows[0].document?.totalMinor).toBe(200_000)
    // The payment made with the receipt stays posted when the receipt is voided.
    expect(statement.rows[1]).toMatchObject({ type: 'PAYMENT', document: null, voided: false })
    // Compact mode marks it too.
    expect(supplierFor().rows[0].voided).toBe(true)
  })

  it('carries no documents in Compact mode, but still counts them', () => {
    receiveStockIn()
    postInvoice({ invoiceDate: '2026-09-07' })
    postInvoice({ invoiceDate: '2026-09-08' })
    const compact = customerFor()
    expect(compact.rows.every((row) => row.document === null)).toBe(true)
    expect(compact.documentCount).toBe(2)
  })
})

// --- Performance ----------------------------------------------------------------------------------------------

describe('the Detailed statement loads documents in bulk', () => {
  /** Counts every query a statement runs. */
  function countingDb(target: Db): { db: Db; count: () => number } {
    let queries = 0
    const proxy = new Proxy(target, {
      get(object, property) {
        const value: unknown = Reflect.get(object, property, object)
        if (property === 'all' || property === 'get') {
          return (...args: unknown[]) => {
            queries++
            return (value as (...rest: unknown[]) => unknown).apply(object, args)
          }
        }
        return typeof value === 'function' ? (value as () => unknown).bind(object) : value
      }
    })
    return { db: proxy, count: () => queries }
  }

  it('runs the same number of queries for one invoice as for six (no query per document)', () => {
    receiveStockIn()
    postInvoice({ invoiceDate: '2026-09-06', lines: [sugarLine(1)] })
    const one = countingDb(db)
    customerStatement(
      one.db,
      { accountId: ali.id, dateFrom: '2026-09-06', dateTo: '2026-09-06', mode: 'DETAILED' },
      NOW
    )
    const queriesForOne = one.count()

    for (const day of ['07', '08', '09', '10', '11']) {
      postInvoice({ invoiceDate: `2026-09-${day}`, lines: [sugarLine(1)] })
    }
    const six = countingDb(db)
    const statement = customerStatement(
      six.db,
      { accountId: ali.id, dateFrom: '2026-09-06', dateTo: '2026-09-11', mode: 'DETAILED' },
      NOW
    )
    expect(statement.rows).toHaveLength(6)
    expect(statement.rows.every((row) => row.document !== null)).toBe(true)
    expect(six.count()).toBe(queriesForOne)
    expect(queriesForOne).toBeLessThan(20)
  })

  it('runs the same number of queries for one receipt as for four', () => {
    purchase({ date: '2026-09-06', boxes: 1 })
    const one = countingDb(db)
    supplierStatement(
      one.db,
      { accountId: abc.id, dateFrom: '2026-09-06', dateTo: '2026-09-06', mode: 'DETAILED' },
      NOW
    )
    const queriesForOne = one.count()

    for (const day of ['07', '08', '09']) purchase({ date: `2026-09-${day}`, boxes: 1 })
    const four = countingDb(db)
    const statement = supplierStatement(
      four.db,
      { accountId: abc.id, dateFrom: '2026-09-06', dateTo: '2026-09-09', mode: 'DETAILED' },
      NOW
    )
    expect(statement.rows.filter((row) => row.document !== null)).toHaveLength(4)
    expect(four.count()).toBe(queriesForOne)
  })

  it('keeps every document of a history longer than one batch of ids', () => {
    receiveStockIn()
    receiveStockIn()
    receiveStockIn()
    const count = STATEMENT_ID_BATCH + 1
    for (let index = 0; index < count; index++) {
      postInvoice({ invoiceDate: '2026-09-06', lines: [sugarLine(1)] })
    }
    const counted = countingDb(db)
    const statement = customerStatement(
      counted.db,
      { accountId: ali.id, ...PERIOD, mode: 'DETAILED' },
      NOW
    )
    expect(statement.rows).toHaveLength(count)
    expect(statement.documentCount).toBe(count)
    expect(statement.rows.every((row) => row.document?.lines.length === 1)).toBe(true)
    expect(statement.rows.at(-1)?.invoiceNo).toBe(`INV-${String(count).padStart(6, '0')}`)
    // Two batches per kind of read: still a handful of queries, not one per invoice.
    expect(counted.count()).toBeLessThan(25)
    assertBalances(statement)
  })

  it('loads a long history without a per-document query and keeps every row', () => {
    receiveStockIn()
    const days = ['06', '07', '08', '09', '10', '11', '12', '13', '14', '15']
    for (const day of days) postInvoice({ invoiceDate: `2026-09-${day}`, lines: [sugarLine(1)] })
    const counted = countingDb(db)
    const statement = customerStatement(
      counted.db,
      { accountId: ali.id, ...PERIOD, mode: 'DETAILED' },
      NOW
    )
    expect(statement.rows).toHaveLength(days.length)
    expect(counted.count()).toBeLessThan(20)
    assertBalances(statement)
  })
})

// --- No internal fields ---------------------------------------------------------------------------------------

describe('a statement carries no internal fields', () => {
  it('has no request ids, movement ids, timestamps or document ids in its rows', () => {
    receiveStockIn()
    postInvoice({ invoiceDate: '2026-09-07' })
    pay(5_000, '2026-09-08')
    purchase({ date: '2026-09-07', boxes: 1, paidNowMinor: 1_000 })
    for (const statement of [
      customerFor({ mode: 'DETAILED' }),
      supplierFor({ mode: 'DETAILED' })
    ]) {
      const text = JSON.stringify(statement.rows)
      for (const internal of ['requestId', 'request_id', 'createdAt', 'created_at', 'movement']) {
        expect(text).not.toContain(internal)
      }
      for (const row of statement.rows as unknown as Array<Record<string, unknown>>) {
        expect(Object.keys(row)).not.toContain('id')
        expect(Object.keys(row)).not.toContain('invoiceId')
        expect(Object.keys(row)).not.toContain('paymentId')
        expect(Object.keys(row)).not.toContain('receiptId')
      }
    }
  })
})
