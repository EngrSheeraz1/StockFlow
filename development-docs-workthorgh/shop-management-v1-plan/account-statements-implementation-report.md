# Account Statements: Implementation Report

Customer Detail and Supplier Detail can now export a professional account statement for any period, as a Statement or a Detailed Statement. The flow is Preview, then Print or Save as PDF, always on A4.

It is a read-only reporting feature, and nothing is committed. The final installer was not rebuilt (`build:win` was not run).

- **Base:** HEAD `2ca5ed6`.
- **Schema:** still version **4**. There is no migration 0005; 0001–0004 are unchanged.

## 1. Customer statement flow

1. Customer Detail → **Export Statement** (in the action bar, next to Adjust Balance; the walk-in customer C-00001 has it too).
2. The dialog asks for the period and the kind of statement:
   - **Period:** the report presets Today / This Month / Last Month / This Year / Custom, reusing `report-period.ts`.
   - **Kind:** Statement or Detailed Statement.
3. **Preview** opens `/customers/:id/statement?from=…&to=…&mode=…`, outside the app shell like the invoice print preview.
4. The page loads `customerStatements.preview`, which calls `customerStatement` in `statements.service.ts`. That function uses:
   - `getCustomer` for the account;
   - `customerBalanceBefore` for the opening balance;
   - `customerLedgerBetween` for the period's rows.

   Both ledger readers live in `customers.service.ts`, next to the existing ledger SQL, which they reuse unchanged.
5. **What the statement shows:**
   - **Header:** the current shop name, address, salesman and both phones; CUSTOMER ACCOUNT STATEMENT; the period; the kind; the date printed.
   - **Account box:** Name, Code, Shop, Phone, Address and City. A field that is empty is left out.
   - **Summary:** Opening Balance, Total Invoices, Total Payments Received, Voids and Adjustments (only when non-zero), and Closing Balance. Balances read **Due / Advance / Settled** (`balanceState`).
   - **Entries:** every ledger type (OPENING, INVOICE, INVOICE_VOID, PAYMENT, PAYMENT_VOID, ADJUSTMENT), worded by the Customer Detail's own `ledgerTypeLabel` and `ledgerReference` (invoice no or RCP-no). An adjustment or void shows its reason under the entry.
   - **Walk-in customer:** its statement works; its balance settles to zero because every sale is paid in full. Walk-in accounting is unchanged.

## 2. Supplier statement flow

- **Flow:** the same as for customers, from Supplier Detail → **Export Statement**. The route is `/suppliers/:id/statement`, the call `supplierStatements.preview`, and the service `supplierStatement`, which uses `getSupplier`, `supplierBalanceBefore` and `supplierLedgerBetween` in `suppliers.service.ts`.
- **Account box:** the supplier's Name, Code, Contact, Phone, and Address and City.
- **Summary:** Opening Balance, Total Purchases, Total Payments Made, Voids and Adjustments, and Closing Balance, with the supplier's Due / Advance / Settled meaning (positive: the shop owes the supplier).
- **Entries:** every type (OPENING, PURCHASE, PURCHASE_VOID, PAYMENT, PAYMENT_VOID, ADJUSTMENT), worded by `supplierLedgerLabel` and `supplierLedgerReference` ("GRN-000002 · Bill ABC-909", "SPAY-000001").
  - **Paid Now:** a payment made with a receipt is its own PAYMENT row on the receipt's date.
  - **Later payments:** they are rows on their own dates.

## 3. Opening, running and closing balance

- **Opening balance:** `Σ amount_minor WHERE entry_date < From` (index `(account, entry_date, id)`).
- **Rows:** the entries with `From ≤ entry_date ≤ To`, ordered by `entry_date, id`. Several entries on one day keep ledger order, and an entry written later but dated earlier sorts by its date.
- **Running balance:** the lifetime running balance.
  - The existing ledger query's window, `sum(amount) OVER (ORDER BY entry_date, id)`, still runs over the **whole account**. The new readers apply the period in the outer query, so the window never restarts at zero.
  - The first row's running balance is the opening balance plus that row's amount.
- **Closing balance:** opening + Σ period amounts. The summary also satisfies opening + charges − payments + other = closing.
- **Proof in tests:** every statement test asserts both identities, and that the closing balance equals the last row's running balance. The packaged check compares both balances with the running balance on the account's own ledger at the period edges.
- **Empty period:** the opening row, "No account activity in this period.", and a closing row equal to the opening balance.

## 4. Void date handling

- **When a void appears:** on the date it was recorded (INVOICE_VOID, PAYMENT_VOID and PURCHASE_VOID are written with the void date). It is never moved back to the document's date, so an invoice voided later stays in its own period and its reversal appears in the later one.
- **Footnote:** every statement prints "Voids appear on the date they were recorded."
- **VOID mark:** a row whose invoice, receipt or payment was voided later carries a small **VOID** mark in Compact and Detailed mode. The reversal row itself is never marked.
- **How it's found:** one bulk query, `SELECT id … WHERE status = 'VOID' AND id IN (…)`, plus the payment's current status that the ledger query already joins.

## 5. Compact mode

- **Columns:** Date | Particulars | Reference | Debit | Credit | Balance. The first row is **Opening Balance** and the last is **Closing Balance**, ruled off and bold.
- **Debit and Credit** follow the shop's books, and the ledger's sign rule is unchanged (positive always increases the balance):
  - **Customer:** Debit is an increase (invoice, payment void, a positive adjustment); Credit is a decrease.
  - **Supplier:** Credit is an increase (purchase, payment void); Debit is a decrease (payment, purchase void).
  - A line above the table says which is which.
- **Amounts:** printed as the invoice prints them, "Amounts in Rs" once, and an advance balance as "1,700.00 Advance".

## 6. Detailed mode

The same rows, plus under each INVOICE or PURCHASE row a compact block. Payments, adjustments, openings and void reversals stay single rows.

- **Invoice block:**
  - Columns: Product | Quantity | Price | Amount. The quantity is in the saved unit(s), e.g. "2 Box + 5 Pc", with the price of each unit ("2,400.00 / 110.00"); the amount is the line's net amount.
  - Totals: Net · Discount · Scheme · Freight · Invoice Total. Discount (line plus extra), Scheme and Freight appear only when non-zero.
  - Everything comes from the invoice's saved snapshots, untouched.
- **Receipt block:**
  - Columns: Product | Quantity | Unit Cost | Line Cost.
  - Totals: Bill No · Reference · Receipt Total.
  - The product name is read from the product, because receipt lines keep no copy, as on the receipt screen.
- **Never shown:** database ids, request ids, movement ids or timestamps.
- **Tests:** the service tests and the renderer tests both assert this, the packaged check searches the PDF text, and the IPC test asserts no row carries an id.

## 7. Bulk loading and performance

- **Detailed invoices:** loaded with **three bulk queries**: headers, `invoice_items WHERE invoice_id IN (…)`, and `invoice_item_quantities … WHERE ii.invoice_id IN (…)`. They are grouped in memory.
- **Detailed receipts:** two bulk queries.
- **Never used for statements:** `readInvoice` and `readReceipt`.
- **Batching:** ids are read in batches of 400 (`STATEMENT_ID_BATCH`), so SQLite's parameter limit can never be reached.
- **Query counts in tests:**
  - a Detailed statement of 6 invoices runs **exactly as many queries** as one of 1;
  - 4 receipts run as many as 1;
  - 401 invoices (more than one batch) run fewer than 25 queries, with every document kept.
- **No truncation:** there is no row or document limit.
- **Long statements:** when a Detailed period holds more than 300 documents, the dialog first reads the quick Compact statement to count them. It then asks, inside the same dialog: "This statement contains many documents (N) and may take longer to generate. Every document is included." The user can **Cancel** or **Continue**, and export is never blocked.
- **Measured:** 306 invoices plus 3 other entries showed in the packaged app in 0.19 s and saved as a 26-page PDF. 305 invoices were posted through the app in 1.1 s.

## 8. PDF and print architecture

- **One printer for every document:** the invoice print core was generalised into `DocumentPrinter` (`src/main/services/document-print.ts`).
  - Unchanged behaviour: the system print dialog, the main-process Save dialog, the remembered last folder, the atomic temporary-file-then-rename write, and the `.pdf` handling.
  - **One busy lock** is shared by invoices and statements: "A document is already being printed or saved as a PDF."
  - `InvoicePrintService` is now a thin adapter over it; the invoice messages and logs are unchanged.
- **New `StatementPrintService`:** prints or saves the statement named by kind, account, period and mode, always on A4.
- **Verification:** the window must show exactly that document.
  - The print target reads the preview's route and its `data-document-key` and `data-paper-size`. It previously read `data-invoice-no`; the invoice document now carries `data-document-key="INVOICE:<no>"`.
  - A statement's route and key carry kind, account, period and mode (`CUSTOMER:2:2026-09-01:2026-09-30:DETAILED`). So a request for a different statement, another kind, another period or mode, an invoice preview, or A5 is refused with FORBIDDEN_STATE.
- **A4 only:** the statement has its own `@page` rule (`documentPageCss`, shared with the invoice).
  - Every page shows "C-00002 Statement <period>" and "Page n of N".
  - Column headings repeat on each page, and an entry and its lines stay together (`break-inside: avoid`).
  - It ignores the invoice paper setting.
- **Save dialog:** its title is now "Save as PDF", since it serves statements too.
- **File names:** `Customer-Statement-Ahmad-Traders-2026-09-01-to-2026-09-30.pdf` and `Supplier-Statement-ABC-Distributors-…`.
  - Built by `statementFileName`, which replaces Windows-invalid characters, collapses spaces, dots and repeated dashes, caps the name at 40 characters and falls back to "Account". It never includes a database id.

## 9. Business identity

- **Header:** uses the **current** Settings (`invoiceBusinessDetails(readSettings)`): shop name, address, salesman and phones. A statement is made today; an empty address or phone line is left out.
- **Invoice snapshots:** untouched. The detailed invoice lines come from each invoice's saved copies.

## 10. IPC and security

- **Six narrow typed calls** (81 → **87**):
  - `customerStatements.preview/print/savePdf`
  - `supplierStatements.preview/print/savePdf`
- **Input:** each takes `StatementInput { accountId, dateFrom, dateTo, mode }`, validated by the shared `StatementInputSchema`:
  - a valid id;
  - real calendar dates, with From ≤ To;
  - mode COMPACT or DETAILED;
  - strict: no path, file name or paper size.

  The renderer validates it for UX and the main process again on every call. Future dates are allowed, as in the report periods ("This Year" runs to 31 December).
- **No additions:** no generic invoke, raw SQL, renderer filesystem or raw `ipcRenderer`. The preload is generated from the contract, and `window.api` is still frozen.

## 11. Tests, coverage and build

**New tests**

| File | Tests | Proves |
| --- | --- | --- |
| `src/shared/statements.test.ts` | 9 | Input rules, preview route, document key, file names |
| `src/main/services/statements.service.test.ts` | 26 | Opening before From; entries on From and To; same-day ordering; back-dated entry; invoice, payment, both voids, adjustment; empty period; walk-in; opening/closing advance; settled; paid-now and later payments; closing = last running balance; detailed lines, units, prices, discount, scheme, freight, bill no, reference; VOID marks (not on reversals); read-only; bulk loading (1 vs 6 invoices, 1 vs 4 receipts, 401 invoices); no internal fields |
| `src/main/services/statement-print.service.test.ts` | 12 | Print and Save PDF on A4, name, atomic write, cancel; refusal for every wrong preview; unknown account and invalid period; shared busy lock and last folder with invoices |
| `src/renderer/src/features/statements/StatementsUi.test.tsx` | 27 | Debit/Credit per kind; Due/Advance/Settled; summary; the printed statement (header, account, rows, opening/closing, VOID mark, footnote, A4 page rule, repeated heading, no internal fields); Detailed blocks; supplier advance; empty period; preview toolbar; route outside the shell; invalid-period route; export form; the in-dialog warning |
| `src/main/ipc/index.test.ts` (new block) | 8 | Preview is read-only; print and save only the shown statement; all six calls re-validate and refuse paths and paper sizes |
| `src/renderer/src/app/routes.test.ts` | 1 | Both statement routes sit outside the app shell |

**Updated tests:** invoice print (the shared printer, the document key, the new busy message), the IPC contract (87 calls and their types), the preload, and the Customers and Suppliers UI (the Export Statement button, including the walk-in customer).

**Gates**, run once on the final code:

| Gate | Result |
| --- | --- |
| `npm run typecheck` | 0 errors |
| `npm run lint` | 0 errors. The 12,188 warnings are all Prettier "Delete ␍" in 39 files this work did not touch (working copies with CRLF line endings); no changed file has one |
| `npm test` | **2,299 passed** in 113 files |
| `npm run test:coverage` | 98.97% statements, 96.65% branches, 99.14% functions, 99.25% lines (thresholds 95, unchanged) |
| `npm run build` | OK: main 459.44 kB, preload 10.76 kB, renderer JS 2,538.99 kB, CSS 79.58 kB |
| `npm run build:unpack` | OK |
| `npm run build:win` | **Not run**, as instructed |

## 12. Packaged check

**Setup**
- The packaged `dist\win-unpacked\StockFlow.exe` ran on temporary appData, redirected at break-on-start.
- The Save dialog was stubbed to answer from a queue.
- Data was seeded through `window.api`: a customer and a supplier with opening balances, 307 invoices, payments (one voided today), an adjustment, and two supplier purchases (one Paid Now, one voided today) plus a later payment.
- The statements were driven through the real UI.

**Result: 39/39 checks passed**
- **Schema:** 4 before and after.
- **Customer, Detailed (12-day period):**
  - the > 300-documents question appeared in the dialog with the count 306;
  - Cancel returned to the unchanged form, which still takes clicks, and Continue opened the preview;
  - the current shop, address, salesman and both phones were shown;
  - opening 7,750.00 Due and closing 55,700.00 Due matched the ledger's running balances;
  - all 309 entries were listed, 306 of them with lines;
  - the voided payment was marked;
  - A4, with the footnote.
- **Customer save and print:**
  - Save as PDF proposed `Customer-Statement-Ahmad-Traders-<from>-to-<to>.pdf` with the dialog titled "Save as PDF";
  - the PDF has 26 A4 pages, contains the expected text and no internal ids;
  - Print sent the preview to the print dialog on A4, not silent;
  - a print call for a statement the preview did not show was refused.
- **Customer, Compact (a period that includes today):** 308 entries without lines, the payment void on today's date, balances matching the ledger, and a 9-page PDF.
- **Supplier, Detailed:**
  - no warning for 2 documents;
  - purchases with bill number, reference and lines;
  - the Paid Now payment and the later payment;
  - the voided purchase marked and its reversal row on today's date;
  - closing 1,700.00 Advance matching the ledger;
  - its professional file name.
  - A customer call could not save the supplier's preview.
- **Invoices:** still save as PDF through the shared printer (INV-000001.pdf, A4, with the shop and salesman).
- **Security:** no Node, Electron or raw IPC in the renderer; `window.api` frozen with **87** calls; **no renderer console errors**.
- **Shutdown:** StockFlow closed as a user closes it: exit 0, with "the database was closed" logged.
- **Real data:** the real `%APPDATA%\StockFlow` and `StockFlow-dev` folders were **unchanged**.

**Bugs this check caught (both fixed and re-verified)**
1. **The long-statement warning.** It was first a second Radix modal (AlertDialog) stacked on the Export dialog. After Cancel, the reopened dialog's overlay covered its own content and `body` kept `pointer-events: none`, so the dialog could not be clicked. The question is now asked inside the same dialog (`StatementLongWarning`), and a test asserts that no second modal is involved.
2. **A reversal row marked VOID.** A PAYMENT_VOID row was marked VOID because its payment's status is VOID. Only the voided PAYMENT (or INVOICE / PURCHASE) row is marked now; tests cover both kinds.

**Harness note (not an app issue):** calling `app.quit()` from inside the debugger stalls a process started with `--inspect-brk`. The check therefore quits as a user does, by closing the window.

## 13. Schema

- **Version:** remains **4**. `migrations/` holds 0001–0004 only, with their checksums unchanged, and no new table, column, trigger or view was added.
- **Accounting:** no rule changed. Customer and supplier ledgers, stock valuation, invoice calculations and voids, receipt voids, supplier purchases, payments, P&L, currency locks, invoice numbering and business snapshots are untouched. The only new SQL is read-only.

## 14. Issues and decisions needing attention

1. **Supplier Debit and Credit:** they follow the shop's books, so a purchase is a Credit and a payment a Debit, the reverse of the customer statement. Each statement says which is which above its rows. If you would rather show purchases under Debit for both, it is a one-line change in `statement-display.ts`.
2. **Voids in the summary:** voids and adjustments are summed in one "Voids and Adjustments" line (shown only when non-zero), so the four requested figures always add up. Invoices and purchases are shown gross.
3. **Future dates:** they are allowed, following the report-period rule. A future To date just shows no entries after today.
4. **The long-statement check:** it reads a quick Compact statement first to count documents, so a Detailed export costs one extra fast read.
5. **Receipt product names:** Detailed supplier statements use the product's **current** name, because receipt lines never kept a copy. Invoice lines use their saved names.
6. **Lint warnings:** the 12,188 line-ending warnings come from 39 CRLF working copies of files this work did not touch. Normalising them (for example with `npx prettier --write` on those files, or a fresh checkout) is a separate clean-up.
7. **Installer:** not rebuilt; `dist\StockFlow-1.0.0-setup.exe` predates this feature.

## 15. Maintaining and extending

**Where it lives**

| Concern | File |
| --- | --- |
| Input rules, row and statement types, route, document key, file name, A4, the 300 threshold, the footnote | `src/shared/statements.ts` |
| Opening balance and the period's rows | `customerBalanceBefore`, `customerLedgerBetween` in `customers.service.ts`; `supplierBalanceBefore`, `supplierLedgerBetween` in `suppliers.service.ts` |
| Building a statement, totals, VOID marks, bulk document lines | `src/main/services/statements.service.ts` |
| Print and Save as PDF of a statement | `src/main/services/statement-print.service.ts` over `document-print.ts` |
| IPC | `customerStatements` and `supplierStatements` in `src/shared/ipc-contract.ts`; handlers in `src/main/ipc/index.ts` |
| Wording, Debit/Credit, summary, the long-statement message | `src/renderer/src/features/statements/statement-display.ts` |
| The printed document and its styles | `StatementPrintDocument.tsx`, `statement-print.css` (on top of `invoices/invoice-print.css`) |
| Preview page, Export dialog | `StatementPrintPage.tsx`, `StatementExportDialog.tsx`; routes in `src/renderer/src/app/routes.ts` |

**Rules to keep**
1. **Running balance:** filter the period outside the ledger query's running-balance window, never inside it, or the balance restarts at zero.
2. **Order:** always `entry_date, id`.
3. **Balances:** closing = opening + the period's movements = the last row's running balance. `assertBalances` in the service tests checks every statement.
4. **Voids:** keep the date they were recorded. Mark only the voided invoice, receipt or payment row, never its reversal.
5. **Bulk reads:** never read documents one by one (`readInvoice` / `readReceipt`). Add a column to the bulk queries instead. The query-count tests fail if a per-document query creeps in.
6. **No limits:** never cap rows or documents; very long Detailed statements only get the warning.
7. **Header and lines:** the header uses the current Settings; invoice lines use the invoice's saved copies.
8. **No internal fields** in rows or print: no ids, request ids or timestamps.

**Common changes**
- **A new ledger entry type:**
  - Add its label in `customer-display.ts` or `supplier-display.ts` and it appears on statements.
  - `totalsOf` counts any type other than the charge type and PAYMENT under "Voids and Adjustments"; decide whether that is right for it.
- **Debit and Credit orientation:** `statementLine` in `statement-display.ts`.
- **The warning threshold:** `DETAILED_STATEMENT_WARNING` in `src/shared/statements.ts`.
- **A new printable document kind:**
  - give it a preview route outside the shell whose root element has `data-print-document`, a unique `data-document-key` and `data-paper-size`;
  - add a small service that builds a `PrintDocument` (route, key, paper, file name, title, log context) and calls `DocumentPrinter.print` / `savePdf`;
  - add narrow typed IPC calls that take no path or printer, and update the IPC contract test and the preload test counts;
  - test the refusal for every wrong preview.
- **Showing another figure in Detailed mode:** add it to `StatementDocument`, to the bulk query that reads its document, and to `DocumentLines` in `StatementPrintDocument.tsx`.

**Tests to run after a change**
- `src/shared/statements.test.ts`
- `src/main/services/statements.service.test.ts`
- `src/main/services/statement-print.service.test.ts`
- `src/main/services/invoice-print.service.test.ts` (the shared printer)
- `src/renderer/src/features/statements`
- the statement block of `src/main/ipc/index.test.ts`

**A packaged check** must run the exe on temporary appData only, redirected at break-on-start with `--inspect-brk`, with the Save dialog stubbed. It should:
- drive Export Statement through the real UI;
- save both kinds as PDF and check them (A4, the expected text, no ids);
- quit by closing the window.
