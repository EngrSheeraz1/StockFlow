// Test-only data for the statement screens and the printed statement. Never imported by application code.
import type {
  CustomerStatement,
  CustomerStatementRow,
  SupplierStatement,
  SupplierStatementRow
} from '@shared/statements'

const BUSINESS = {
  shopName: 'Iftikhar and Arshad Traders',
  shopAddress: 'Shop 12, Main Bazar, Mingora',
  salesmanName: 'Mansoor Iqbal',
  salesmanPhone1: '03179927633',
  salesmanPhone2: '03463820629'
}

const CURRENCY = { code: 'PKR', symbol: 'Rs', minorDigits: 2 }

function customerRow(overrides: Partial<CustomerStatementRow>): CustomerStatementRow {
  return {
    entryDate: '2026-09-05',
    type: 'INVOICE',
    amountMinor: 0,
    runningBalanceMinor: 0,
    note: null,
    voided: false,
    document: null,
    invoiceNo: null,
    paymentNo: null,
    paymentMethod: null,
    paymentStatus: null,
    ...overrides
  }
}

/**
 * C-00002 Ahmad Traders, September 2026: Rs 1,000 owed before; INV-000001 (Rs 6,750, two lines, discount, scheme and
 * freight); RCP-000001 of Rs 200 by bank, voided later; a Rs 20 adjustment; the payment's void.
 */
export function customerStatementData(
  overrides: Partial<CustomerStatement> = {}
): CustomerStatement {
  return {
    kind: 'CUSTOMER',
    mode: 'COMPACT',
    account: {
      id: 2,
      code: 'C-00002',
      name: 'Ahmad Traders',
      subtitle: 'Ahmad Kiryana',
      phone: '0300-1234567',
      address: 'Main Bazar',
      city: 'Lahore'
    },
    business: BUSINESS,
    currency: CURRENCY,
    dateFrom: '2026-09-01',
    dateTo: '2026-09-30',
    generatedOn: '2026-09-29',
    totals: {
      openingMinor: 100_000,
      chargesMinor: 675_000,
      paymentsMinor: 20_000,
      otherMinor: 22_000,
      closingMinor: 777_000
    },
    rows: [
      customerRow({
        entryDate: '2026-09-05',
        type: 'INVOICE',
        amountMinor: 675_000,
        runningBalanceMinor: 775_000,
        invoiceNo: 'INV-000001'
      }),
      customerRow({
        entryDate: '2026-09-10',
        type: 'PAYMENT',
        amountMinor: -20_000,
        runningBalanceMinor: 755_000,
        paymentNo: 'RCP-000001',
        paymentMethod: 'BANK',
        paymentStatus: 'VOID',
        voided: true
      }),
      customerRow({
        entryDate: '2026-09-12',
        type: 'ADJUSTMENT',
        amountMinor: 2_000,
        runningBalanceMinor: 757_000,
        note: 'Agreed price difference'
      }),
      customerRow({
        entryDate: '2026-09-18',
        type: 'PAYMENT_VOID',
        amountMinor: 20_000,
        runningBalanceMinor: 777_000,
        paymentNo: 'RCP-000001',
        paymentMethod: 'BANK',
        paymentStatus: 'VOID',
        note: 'Cheque bounced'
      })
    ],
    documentCount: 1,
    pdfFileName: 'Customer-Statement-Ahmad-Traders-2026-09-01-to-2026-09-30.pdf',
    documentKey: 'CUSTOMER:2:2026-09-01:2026-09-30:COMPACT',
    ...overrides
  }
}

/** The same statement in Detailed mode: the invoice's lines and totals under its row. */
export function detailedCustomerStatementData(): CustomerStatement {
  const compact = customerStatementData()
  return {
    ...compact,
    mode: 'DETAILED',
    documentKey: 'CUSTOMER:2:2026-09-01:2026-09-30:DETAILED',
    rows: compact.rows.map((row) =>
      row.type === 'INVOICE'
        ? {
            ...row,
            document: {
              lines: [
                {
                  productName: 'Tea 950g',
                  quantityText: '2 Box + 5 Pc',
                  unitAmountsMinor: [240_000, 11_000],
                  lineAmountMinor: 498_250
                },
                {
                  productName: 'Sugar',
                  quantityText: '10 Kg',
                  unitAmountsMinor: [16_000],
                  lineAmountMinor: 160_000
                }
              ],
              netMinor: 655_000,
              discountMinor: 30_000,
              schemeMinor: 10_000,
              freightMinor: 20_000,
              totalMinor: 675_000,
              billNo: null,
              reference: null
            }
          }
        : row
    )
  }
}

function supplierRow(overrides: Partial<SupplierStatementRow>): SupplierStatementRow {
  return {
    entryDate: '2026-09-06',
    type: 'PURCHASE',
    amountMinor: 0,
    runningBalanceMinor: 0,
    note: null,
    voided: false,
    document: null,
    receiptNo: null,
    supplierBillNo: null,
    paymentNo: null,
    paymentMethod: null,
    paymentStatus: null,
    ...overrides
  }
}

/**
 * SUP-00001 ABC Distributors, September 2026: Rs 5,000 owed before; GRN-000002 (bill ABC-909, Rs 6,300) with Rs 1,000
 * paid at delivery; Rs 12,000 paid later, which leaves the shop Rs 1,700 in advance.
 */
export function supplierStatementData(
  overrides: Partial<SupplierStatement> = {}
): SupplierStatement {
  return {
    kind: 'SUPPLIER',
    mode: 'DETAILED',
    account: {
      id: 1,
      code: 'SUP-00001',
      name: 'ABC Distributors',
      subtitle: 'Bilal Khan',
      phone: '0321-7654321',
      address: 'Wholesale Market',
      city: 'Karachi'
    },
    business: BUSINESS,
    currency: CURRENCY,
    dateFrom: '2026-09-01',
    dateTo: '2026-09-30',
    generatedOn: '2026-09-29',
    totals: {
      openingMinor: 500_000,
      chargesMinor: 630_000,
      paymentsMinor: 1_300_000,
      otherMinor: 0,
      closingMinor: -170_000
    },
    rows: [
      supplierRow({
        entryDate: '2026-09-06',
        type: 'PURCHASE',
        amountMinor: 630_000,
        runningBalanceMinor: 1_130_000,
        receiptNo: 'GRN-000002',
        supplierBillNo: 'ABC-909',
        document: {
          lines: [
            {
              productName: 'Tea 950g',
              quantityText: '3 Box',
              unitAmountsMinor: [210_000],
              lineAmountMinor: 630_000
            }
          ],
          netMinor: 630_000,
          discountMinor: null,
          schemeMinor: null,
          freightMinor: null,
          totalMinor: 630_000,
          billNo: 'ABC-909',
          reference: 'Truck 12'
        }
      }),
      supplierRow({
        entryDate: '2026-09-06',
        type: 'PAYMENT',
        amountMinor: -100_000,
        runningBalanceMinor: 1_030_000,
        paymentNo: 'SPAY-000001',
        paymentMethod: 'CASH',
        paymentStatus: 'POSTED'
      }),
      supplierRow({
        entryDate: '2026-09-12',
        type: 'PAYMENT',
        amountMinor: -1_200_000,
        runningBalanceMinor: -170_000,
        paymentNo: 'SPAY-000002',
        paymentMethod: 'BANK',
        paymentStatus: 'POSTED'
      })
    ],
    documentCount: 1,
    pdfFileName: 'Supplier-Statement-ABC-Distributors-2026-09-01-to-2026-09-30.pdf',
    documentKey: 'SUPPLIER:1:2026-09-01:2026-09-30:DETAILED',
    ...overrides
  }
}
