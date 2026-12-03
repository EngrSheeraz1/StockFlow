import { formatMoney } from '@shared/domain'
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_REFERENCE_MAX,
  methodTakesReference
} from '@shared/payments'
import { Card, CardContent, CardHeader, CardTitle } from '@renderer/components/ui/card'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { cn } from '@renderer/lib/utils'
import { balanceClassName, balanceText } from '../customers/customer-display'
import { formatAmount, type CurrencyFormat } from '../products/product-display'
import type { InvoiceDraft, InvoiceDraftAction } from './invoice-draft'
import type { InvoiceSummary } from './invoice-summary'
import { CellError } from './InvoiceLineRows'

export interface InvoiceTotalsPanelProps {
  readonly draft: InvoiceDraft
  readonly summary: InvoiceSummary
  readonly currency: CurrencyFormat
  readonly errors: Readonly<Record<string, string>>
  readonly dispatch: (action: InvoiceDraftAction) => void
}

/** Whether a row adds to or takes from the amount above it; shown beside the amount so the sum reads by itself. */
type Sign = '+' | '−'

/**
 * The invoice totals from the shared calculator (a preview: the main process recalculates when posting), the amount
 * received with its payment method, and the customer's account after the invoice.
 *
 * Two steps side by side, each a sum that ends in its result: the bill (gross − discounts = net invoice, + freight =
 * total) and the payment (previous balance + this bill − received = net outstanding). The signs are written next to
 * the amounts, so the operator can follow how every figure is reached.
 */
export function InvoiceTotalsPanel({
  draft,
  summary,
  currency,
  errors,
  dispatch
}: InvoiceTotalsPanelProps): React.JSX.Element {
  const { totals, walkIn } = summary
  const amount = (value: number | undefined): string =>
    value === undefined ? '—' : formatAmount(value, currency)
  const balance = (value: number | undefined): string =>
    value === undefined ? '—' : balanceText(value, currency)
  const received = totals?.receivedMinor ?? 0

  return (
    <Card className="gap-0 py-0">
      <CardHeader className="border-b px-4 py-3">
        <CardTitle className="text-base">Totals</CardTitle>
      </CardHeader>
      <CardContent className="grid px-0 lg:grid-cols-2">
        <section aria-labelledby="totals-bill" className="flex flex-col gap-3 px-4 py-4">
          <StepTitle
            id="totals-bill"
            step={1}
            title="Bill"
            hint="Products, less discounts, plus freight."
          />
          <dl className="grid gap-2.5 text-sm">
            <AmountRow label="Gross" value={amount(totals?.grossMinor)} />
            <AmountRow label="Line Discounts" sign="−" value={amount(totals?.lineDiscountMinor)} />
            <AmountRow label="Scheme Discounts" sign="−" value={amount(totals?.lineSchemeMinor)} />
            <InputRow
              id="invoice-extra-discount"
              label="Extra Discount"
              sign="−"
              value={draft.extraDiscount}
              error={errors.extraDiscount}
              onChange={(value) => dispatch({ type: 'setField', field: 'extraDiscount', value })}
            />
            <ResultRow label="Net Invoice" value={amount(totals?.netMinor)} />
            <InputRow
              id="invoice-freight"
              label="Freight"
              sign="+"
              value={draft.freight}
              error={errors.freight}
              onChange={(value) => dispatch({ type: 'setField', field: 'freight', value })}
            />
          </dl>
          {/* mt-auto lines the two results up across the card, whichever step is taller. */}
          <dl className="mt-auto text-sm">
            <ResultRow label="Total" value={amount(totals?.totalMinor)} large />
          </dl>
        </section>

        <section
          aria-labelledby="totals-payment"
          className="flex flex-col gap-3 border-t px-4 py-4 lg:border-t-0 lg:border-l"
        >
          <StepTitle
            id="totals-payment"
            step={2}
            title="Payment"
            hint="The customer's account after this bill."
          />
          <dl className="grid gap-2.5 text-sm">
            <AmountRow label="Previous Balance" value={balance(totals?.previousBalanceMinor)} />
            <AmountRow label="This Bill" sign="+" value={amount(totals?.totalMinor)} />
            {walkIn ? (
              <InputRow
                id="invoice-received"
                label="Received"
                sign="−"
                value={
                  totals === null
                    ? ''
                    : formatMoney(totals.receivedMinor, { minorDigits: currency.minorDigits })
                }
                readOnly
                hint="Received equals the total for a cash sale."
                error={errors.received}
              />
            ) : (
              <InputRow
                id="invoice-received"
                label="Received"
                sign="−"
                value={draft.received}
                hint="Money received with this invoice: none, part, all or more."
                error={errors.received}
                onChange={(value) => dispatch({ type: 'setField', field: 'received', value })}
              />
            )}
          </dl>

          {received > 0 && (
            <div className="grid gap-3 px-3 sm:grid-cols-2">
              <div className="grid content-start gap-1.5">
                <Label htmlFor="invoice-payment-method">Payment Method</Label>
                <Select
                  value={draft.paymentMethod}
                  onValueChange={(value) => {
                    // Radix reports '' while a new value's option is not mounted yet; a user never picks ''.
                    if (value !== '')
                      dispatch({
                        type: 'setPaymentMethod',
                        method: value as InvoiceDraft['paymentMethod']
                      })
                  }}
                >
                  <SelectTrigger id="invoice-payment-method" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYMENT_METHODS.map((method) => (
                      <SelectItem key={method} value={method}>
                        {PAYMENT_METHOD_LABELS[method]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <CellError message={errors.paymentMethod} />
              </div>
              {/* Cash has no cheque or transfer number, so the box only shows for the other methods. */}
              {methodTakesReference(draft.paymentMethod) && (
                <div className="grid content-start gap-1.5">
                  <Label htmlFor="invoice-payment-reference">Payment Reference</Label>
                  <Input
                    id="invoice-payment-reference"
                    maxLength={PAYMENT_REFERENCE_MAX}
                    autoComplete="off"
                    value={draft.paymentReference}
                    onChange={(event) =>
                      dispatch({
                        type: 'setField',
                        field: 'paymentReference',
                        value: event.target.value
                      })
                    }
                  />
                  {errors.paymentReference ? (
                    <CellError message={errors.paymentReference} />
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Cheque or transfer number. Optional.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <dl className="mt-auto text-sm">
            <ResultRow
              label="Net Outstanding"
              value={balance(totals?.netOutstandingMinor)}
              valueClassName={totals === null ? '' : balanceClassName(totals.netOutstandingMinor)}
            />
          </dl>
        </section>
      </CardContent>
      {errors.totals && (
        <div className="border-t px-4 py-3">
          <CellError message={errors.totals} />
        </div>
      )}
    </Card>
  )
}

/** A numbered step with a line saying what it adds up. */
function StepTitle({
  id,
  step,
  title,
  hint
}: {
  id: string
  step: number
  title: string
  hint: string
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <span
        aria-hidden
        className="flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground"
      >
        {step}
      </span>
      <h3 id={id} className="text-sm font-semibold">
        {title}
      </h3>
      <span className="text-xs text-muted-foreground">{hint}</span>
    </div>
  )
}

/** The sign column: the same width with or without a sign, so every amount ends at the same edge. */
function SignMark({ sign }: { sign?: Sign }): React.JSX.Element {
  return (
    <span aria-hidden className="w-3 shrink-0 text-center text-muted-foreground">
      {sign ?? ''}
    </span>
  )
}

function AmountRow({
  label,
  value,
  sign
}: {
  label: string
  value: string
  sign?: Sign
}): React.JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-4 px-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex items-baseline gap-2 tabular-nums">
        {/* No sign before "—": there is no amount yet to add or take away. */}
        <SignMark sign={value === '—' ? undefined : sign} />
        {value}
      </dd>
    </div>
  )
}

/** The figure a step adds up to, on a shaded band so it stands apart from the rows that make it. */
function ResultRow({
  label,
  value,
  large,
  valueClassName = ''
}: {
  label: string
  value: string
  large?: boolean
  valueClassName?: string
}): React.JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-4 rounded-md bg-muted/60 px-3 py-2">
      <dt className="font-medium">{label}</dt>
      <dd className={cn('font-semibold tabular-nums', large && 'text-lg', valueClassName)}>
        {value}
      </dd>
    </div>
  )
}

function InputRow({
  id,
  label,
  value,
  sign,
  hint,
  error,
  readOnly,
  onChange
}: {
  id: string
  label: string
  value: string
  sign: Sign
  hint?: string
  error: string | undefined
  readOnly?: boolean
  onChange?: (value: string) => void
}): React.JSX.Element {
  return (
    <div className="grid gap-1 px-3">
      <div className="flex items-center justify-between gap-4">
        <dt>
          <Label htmlFor={id} className="font-normal text-muted-foreground">
            {label}
          </Label>
        </dt>
        <dd className="flex items-center gap-2">
          <SignMark sign={sign} />
          <Input
            id={id}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            className="w-40 text-right tabular-nums read-only:bg-muted"
            aria-invalid={error ? true : undefined}
            readOnly={readOnly}
            value={value}
            onChange={(event) => onChange?.(event.target.value)}
          />
        </dd>
      </div>
      {error ? (
        <p className="text-right text-xs text-destructive">{error}</p>
      ) : (
        hint && <p className="text-right text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  )
}
