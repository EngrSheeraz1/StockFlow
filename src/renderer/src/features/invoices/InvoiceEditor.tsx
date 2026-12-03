import { Eraser, PackageSearch, Printer } from 'lucide-react'
import type { CustomerListItem } from '@shared/customers'
import { formatDisplayDate } from '@shared/dates'
import {
  ADDA_NAME_MAX,
  BILTY_NO_MAX,
  CHECKED_BY_MAX,
  MAX_INVOICE_LINES,
  PRICE_TIERS,
  PRICE_TIER_LABELS,
  TRANSPORT_NAME_MAX,
  salesmanPhoneText,
  type InvoiceBusinessDetails,
  type InvoiceContext
} from '@shared/invoices'
import type { ProductSearchItem } from '@shared/products'
import { Button } from '@renderer/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@renderer/components/ui/card'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { Table, TableHead, TableHeader, TableRow } from '@renderer/components/ui/table'
import { cn } from '@renderer/lib/utils'
import { balanceClassName, balanceText, customerLabel } from '../customers/customer-display'
import { CustomerPicker } from '../customers/CustomerPicker'
import { FormField } from '../customers/FormField'
import type { CurrencyFormat } from '../products/product-display'
import { ProductPicker } from '../stock/ProductPicker'
import { POST_ACTION_LABELS, type PostAction } from './invoice-actions'
import type { DraftTextField, InvoiceDraft, InvoiceDraftAction } from './invoice-draft'
import type { InvoiceSummary } from './invoice-summary'
import { CellError, InvoiceLineRows } from './InvoiceLineRows'
import { InvoiceTotalsPanel } from './InvoiceTotalsPanel'

export interface InvoiceEditorProps {
  readonly draft: InvoiceDraft
  readonly summary: InvoiceSummary
  readonly currency: CurrencyFormat
  /** Today, the next invoice number and the posting-date floor, from the main process. */
  readonly context: InvoiceContext | undefined
  /** The shop and salesman in Settings: printed on the invoice and saved with it when it is posted. */
  readonly business: InvoiceBusinessDetails
  /** The chosen customer's current balance (read fresh). */
  readonly customerBalanceMinor: number
  /** Messages to show, by draft path. Stock warnings are shown from the summary at all times. */
  readonly errors: Readonly<Record<string, string>>
  readonly posting: boolean
  readonly dispatch: (action: InvoiceDraftAction) => void
  readonly onPickCustomer: (customer: CustomerListItem) => void
  readonly onAddProduct: (product: ProductSearchItem) => void
  /** Post Invoice, or Post & Print. */
  readonly onPost: (action: PostAction) => void
  readonly onClear: () => void
}

const OPTIONAL_FIELDS: ReadonlyArray<[DraftTextField, string, number, string]> = [
  ['biltyNo', 'Bilty No', BILTY_NO_MAX, 'Optional.'],
  ['transportName', 'Transport', TRANSPORT_NAME_MAX, 'Optional.'],
  ['addaName', 'Adda', ADDA_NAME_MAX, 'Optional.'],
  ['checkedBy', 'Checked By', CHECKED_BY_MAX, 'Optional.']
]

/** Sales → New Invoice: the header, the product lines and the totals of one invoice being entered. */
export function InvoiceEditor({
  draft,
  summary,
  currency,
  context,
  business,
  customerBalanceMinor,
  errors,
  posting,
  dispatch,
  onPickCustomer,
  onAddProduct,
  onPost,
  onClear
}: InvoiceEditorProps): React.JSX.Element {
  const { customer } = draft
  const floor = context?.earliestDateSetBy
  const dateHint =
    floor && context?.earliestDate
      ? `Earliest allowed: ${formatDisplayDate(context.earliestDate)} (${floor.code} ${floor.name} has later ${floor.kind === 'CUSTOMER' ? 'account' : 'stock'} activity).`
      : 'Today or earlier.'
  const empty = draft.lines.length === 0
  const full = draft.lines.length >= MAX_INVOICE_LINES

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4 pb-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">New Invoice</h1>
          <p className="text-sm text-muted-foreground">
            Stock, the customer&apos;s account and any money received are saved together when the
            invoice is posted.
          </p>
        </div>
        <p className="text-sm text-muted-foreground">
          Next invoice number{' '}
          <span className="font-mono font-medium text-foreground">
            {context?.nextInvoiceNo ?? '—'}
          </span>{' '}
          (assigned when the invoice is posted)
        </p>
      </div>

      <Card className="py-4">
        <CardContent className="grid gap-4 px-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="grid content-start gap-1.5 sm:col-span-2">
            <Label htmlFor="invoice-customer">Customer</Label>
            {/* Every bill goes to a customer account: the walk-in customer of old cash sales is not offered. */}
            <CustomerPicker
              id="invoice-customer"
              ariaLabel="Customer"
              label={customer === null ? '' : customerLabel(customer)}
              invalid={errors.customer !== undefined}
              excludeWalkIn
              onPick={onPickCustomer}
            />
            {errors.customer ? (
              <p className="text-sm text-destructive">{errors.customer}</p>
            ) : customer === null ? (
              <p className="text-xs text-muted-foreground">
                Search by code, name, shop, phone or city.
              </p>
            ) : (
              <p className="text-sm">
                <span className="text-muted-foreground">Current balance</span>{' '}
                <span className={`font-medium ${balanceClassName(customerBalanceMinor)}`}>
                  {balanceText(customerBalanceMinor, currency)}
                </span>
              </p>
            )}
          </div>

          <FormField
            id="invoice-date"
            label="Invoice Date"
            error={errors.invoiceDate}
            hint={dateHint}
          >
            <Input
              id="invoice-date"
              type="date"
              min={context?.earliestDate ?? undefined}
              max={context?.today}
              aria-invalid={errors.invoiceDate ? true : undefined}
              value={draft.invoiceDate}
              onChange={(event) =>
                dispatch({ type: 'setField', field: 'invoiceDate', value: event.target.value })
              }
            />
          </FormField>

          <div className="grid content-start gap-1.5">
            <Label id="invoice-tier-label">Price Tier</Label>
            <div
              role="group"
              aria-labelledby="invoice-tier-label"
              className="inline-flex w-fit rounded-md border p-0.5"
            >
              {PRICE_TIERS.map((tier) => (
                <button
                  key={tier}
                  type="button"
                  aria-pressed={draft.priceTier === tier}
                  className={cn(
                    'rounded px-3 py-1.5 text-sm font-medium transition-colors',
                    draft.priceTier === tier
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                  onClick={() => dispatch({ type: 'setPriceTier', tier })}
                >
                  {PRICE_TIER_LABELS[tier]}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Unit prices start from this tier.</p>
          </div>

          {OPTIONAL_FIELDS.map(([field, label, max, hint]) => (
            <FormField
              key={field}
              id={`invoice-${field}`}
              label={label}
              error={errors[field]}
              hint={hint}
            >
              <Input
                id={`invoice-${field}`}
                maxLength={max}
                autoComplete="off"
                aria-invalid={errors[field] ? true : undefined}
                value={draft[field]}
                onChange={(event) =>
                  dispatch({ type: 'setField', field, value: event.target.value })
                }
              />
            </FormField>
          ))}
        </CardContent>
      </Card>

      <Card className="gap-0 py-0">
        <CardHeader className="border-b px-4 py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <CardTitle className="text-base">Products</CardTitle>
            {draft.lines.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {draft.lines.length} of {MAX_INVOICE_LINES} lines
              </p>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 px-4 py-4">
          {draft.lines.length > 0 && (
            // One table for the whole invoice: every product is a row across it, so quantities and amounts read
            // down a column instead of being hunted for in a card each.
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8">#</TableHead>
                  <TableHead className="min-w-60">Product</TableHead>
                  <TableHead className="w-32">Unit</TableHead>
                  <TableHead className="w-20">Qty</TableHead>
                  <TableHead className="w-28">Unit Price</TableHead>
                  <TableHead className="w-28 text-right">Amount</TableHead>
                  <TableHead className="w-8">
                    <span className="sr-only">Remove unit</span>
                  </TableHead>
                  <TableHead className="w-40">Discount</TableHead>
                  <TableHead className="w-24">Scheme</TableHead>
                  <TableHead className="w-28 text-right">Net</TableHead>
                  <TableHead className="w-10">
                    <span className="sr-only">Remove product</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              {draft.lines.map((line, index) => (
                <InvoiceLineRows
                  key={line.key}
                  line={line}
                  index={index}
                  summary={summary.lines[index]}
                  priceTier={draft.priceTier}
                  currency={currency}
                  errors={errors}
                  stockWarning={summary.issues[`lines.${index}.stock`]}
                  dispatch={dispatch}
                />
              ))}
            </Table>
          )}
          <CellError message={errors.lines} />
          {/*
            One place to add products, before and after the first. The search box keeps its place in the tree in both
            cases, so it keeps focus after a product is added and the next one can be typed straight away.
          */}
          <div
            className={cn(
              'flex flex-col items-center gap-2 text-center',
              empty && 'rounded-lg border border-dashed bg-muted/30 px-4 py-8'
            )}
          >
            {empty && (
              <span className="flex size-11 items-center justify-center rounded-full bg-background shadow-xs">
                <PackageSearch className="size-5 text-muted-foreground" aria-hidden />
              </span>
            )}
            <Label htmlFor="invoice-add-product" className={empty ? 'text-base' : undefined}>
              {empty ? 'Add the first product to this bill' : 'Add another product'}
            </Label>
            <div className="w-full max-w-2xl">
              <ProductPicker
                id="invoice-add-product"
                label=""
                ariaLabel="Add Product"
                size="large"
                placeholder="Search products by name, code or company…"
                disabled={full}
                onPick={onAddProduct}
              />
            </div>
            {full ? (
              <p className="text-xs text-muted-foreground">
                This invoice already has the most lines allowed ({MAX_INVOICE_LINES}).
              </p>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>Click the box to see all products, or start typing to search.</span>
                <span className="inline-flex items-center gap-1">
                  <Key>↑</Key>
                  <Key>↓</Key> choose
                </span>
                <span className="inline-flex items-center gap-1">
                  <Key>Enter</Key> add
                </span>
                <span className="inline-flex items-center gap-1">
                  <Key>Esc</Key> close
                </span>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* The totals follow the products straight away; what the bill will print about the shop comes last. */}
      <InvoiceTotalsPanel
        draft={draft}
        summary={summary}
        currency={currency}
        errors={errors}
        dispatch={dispatch}
      />

      <InvoiceBusinessPanel business={business} />

      {errors.root && <p className="text-sm text-destructive">{errors.root}</p>}
      <div className="flex justify-end gap-2">
        {/* Bordered like Post Invoice, with an icon so it is clearly not one of the Post buttons. */}
        <Button type="button" variant="outline" disabled={posting} onClick={onClear}>
          <Eraser aria-hidden />
          Clear
        </Button>
        {/* Both save the invoice; Post & Print then opens its print preview, where Print is one click. */}
        <Button
          type="button"
          variant="outline"
          disabled={posting || summary.stockBlocked}
          title={summary.stockBlocked ? 'A line needs more stock than is available.' : undefined}
          onClick={() => onPost('POST')}
        >
          {POST_ACTION_LABELS.POST}
        </Button>
        <Button
          type="button"
          disabled={posting || summary.stockBlocked}
          title={summary.stockBlocked ? 'A line needs more stock than is available.' : undefined}
          onClick={() => onPost('PRINT')}
        >
          <Printer aria-hidden />
          {POST_ACTION_LABELS.PRINT}
        </Button>
      </div>
    </div>
  )
}

/**
 * The shop and salesman the invoice will be printed with, from Settings. Read-only here: posting saves them with the
 * invoice, so a later change in Settings never alters it.
 */
function InvoiceBusinessPanel({
  business
}: {
  business: InvoiceBusinessDetails
}): React.JSX.Element {
  const phones = salesmanPhoneText(business.salesmanPhone1, business.salesmanPhone2)
  return (
    <section
      aria-label="Printed on the invoice"
      // A strip across the page, its fields side by side: stacked in a narrow box they left the row half empty.
      className="rounded-xl border bg-card px-4 py-3 text-sm text-card-foreground shadow-sm"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Printed on the invoice
        </h2>
        <p className="text-xs text-muted-foreground">
          From Settings. Saved with the invoice when it is posted.
        </p>
      </div>
      <dl className="mt-2 grid gap-x-8 gap-y-2 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted-foreground">Shop</dt>
          <dd className="font-semibold">{business.shopName}</dd>
          {business.shopAddress !== null && (
            <dd className="text-muted-foreground">{business.shopAddress}</dd>
          )}
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Salesman</dt>
          <dd className="font-medium">{business.salesmanName}</dd>
        </div>
        {phones !== null && (
          <div>
            <dt className="text-xs text-muted-foreground">Phone</dt>
            <dd className="tabular-nums">{phones}</dd>
          </div>
        )}
      </dl>
    </section>
  )
}

/** A key on the keyboard, as the Add Product hint shows it. */
function Key({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border bg-background px-1 font-sans text-[11px] font-medium text-foreground shadow-xs">
      {children}
    </kbd>
  )
}
