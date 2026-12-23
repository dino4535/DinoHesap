import mssql from 'mssql'
import { safeDate, toNumberFlexible, toNumberOrUndef, toStringOrUndef, type Db } from './ortak.js'

export type SalesFileMeta = { fileName: string; fileDate?: string; depotCode?: string }
export type ImportRuntimeState = {
  upsertedPositions: Set<string>
  upsertedCustomers: Set<string>
  upsertedProducts: Set<string>
  knownInvoices: Set<string>
}
export type ImportPositionProgress = {
  positionCode: string
  totalInvoices: number
  totalCollections: number
  processedInvoices: number
  processedCollections: number
  status: 'pending' | 'processing' | 'imported' | 'updated' | 'same' | 'locked' | 'failed'
  progressPercent: number
  message?: string
}
export type ImportResultFile = {
  fileName: string
  invoiceCount: number
  paymentCount: number
  depotCode?: string
  fileDate?: string
  skipped?: boolean
  skippedPositions?: string[]
  /** Önceki dosyada olup bu dosyada olmayan pozisyonlar; verileri korunur. */
  missingPositions?: string[]
  /** Kapanmış başka bir hesaba ait olduğu için alınmayan fatura ve tahsilat sayısı. */
  lockedRecordCount?: number
  positions?: ImportPositionProgress[]
}
export type RawSalesFile = { INVOICES?: unknown; COLLECTIONS?: unknown; Id?: unknown; RowCount?: unknown; ModDate?: unknown }
export type RawInvoice = {
  CODE?: unknown
  ISEDOS?: unknown
  LEGALNUMBER?: unknown
  STATUS?: unknown
  SALESTYPE?: unknown
  ISSUEDATE?: unknown
  DUEDATE?: unknown
  CREDITDAYS?: unknown
  NETAMOUNT?: unknown
  GROSSAMOUNT?: unknown
  OUTSTANDINGAMOUNT?: unknown
  TAXAMOUNT?: unknown
  TOTAL_DISCOUNT?: unknown
  CUSTOMER?: {
    CODE?: unknown
    REGISTEREDNAME?: unknown
    TAXNUMBER?: unknown
    LICENSENUMBER?: unknown
  }
  POSITION?: {
    CODE?: unknown
    DESCRIPTION?: unknown
  }
  PAYMENTS?: unknown
  DETAILS?: unknown
  RETURNGOODS?: unknown
}

export type RawInvoicePayment = {
  CODE?: unknown
  ISSUEDATE?: unknown
  AMOUNT?: unknown
  PAYMENTFORM?: {
    CODE?: unknown
    DESCRIPTION?: unknown
  }
  PAYMENT_FORM?: {
    CODE?: unknown
    DESCRIPTION?: unknown
  }
}

export type RawInvoiceDetailProduct = {
  SEQUENCE?: unknown
  CODE?: unknown
  DESCRIPTION?: unknown
}

export type RawInvoiceDetail = {
  PRODUCT?: RawInvoiceDetailProduct
  QUANTITY?: unknown
  NETAMOUNT?: unknown
  GROSSAMOUNT?: unknown
  PRICE?: unknown
  AVAILABILITY?: unknown
}

export type RawCollection = {
  POSITION?: {
    CODE?: unknown
    DESCRIPTION?: unknown
  }
  CODE?: unknown
  INVOICE_CODE?: unknown
  ISSUEDATE?: unknown
  AMOUNT?: unknown
  PAYMENTFORM?: {
    CODE?: unknown
    DESCRIPTION?: unknown
  }
  CUSTOMER?: {
    CODE?: unknown
    REGISTEREDNAME?: unknown
    TAXNUMBER?: unknown
    LICENSENUMBER?: unknown
  }
}

export function computePaymentKey(invoiceCode: string, p: { code?: string; issueDate?: string; amount: number; formCode?: string }) {
  return `${invoiceCode}|${p.code ?? ''}|${p.issueDate ?? ''}|${p.amount}|${p.formCode ?? ''}`
}

export function computeInvoicePaymentKey(invoiceCode: string, p: { code?: string; issueDate?: string; amount: number; formCode?: string }) {
  return `INV|${computePaymentKey(invoiceCode, p)}`
}

export async function ensureDist2kPosition(pool: Db, state: ImportRuntimeState, positionCode: string, positionDescription: string) {
  if (state.upsertedPositions.has(positionCode)) return
  await pool
    .request()
    .input('PositionCode', mssql.NVarChar(20), positionCode)
    .input('Description', mssql.NVarChar(100), positionDescription)
    .query(`
MERGE dist2k.DIM_POSITION WITH (HOLDLOCK) AS t
USING (SELECT @PositionCode AS position_code, @Description AS description) AS s
ON t.position_code = s.position_code
WHEN MATCHED THEN UPDATE SET description = s.description
WHEN NOT MATCHED THEN INSERT (position_code, description) VALUES (s.position_code, s.description);
`)
  state.upsertedPositions.add(positionCode)
}

export async function ensureDist2kCustomer(
  pool: Db,
  state: ImportRuntimeState,
  customerCode: string,
  customerName: string,
  customerTaxNumber: string | null,
  customerLicenseNumber: string | null,
) {
  if (state.upsertedCustomers.has(customerCode)) return
  await pool
    .request()
    .input('CustomerCode', mssql.NVarChar(30), customerCode)
    .input('RegisteredName', mssql.NVarChar(200), customerName)
    .input('TaxNumber', mssql.NVarChar(20), customerTaxNumber ? customerTaxNumber.slice(0, 20) : null)
    .input('LicenseNumber', mssql.NVarChar(30), customerLicenseNumber ? customerLicenseNumber.slice(0, 30) : null)
    .query(`
MERGE dist2k.DIM_CUSTOMER WITH (HOLDLOCK) AS t
USING (
  SELECT @CustomerCode AS customer_code, @RegisteredName AS registered_name, @TaxNumber AS tax_number, @LicenseNumber AS license_number
) AS s
ON t.customer_code = s.customer_code
WHEN MATCHED THEN UPDATE SET
  registered_name = s.registered_name,
  tax_number = s.tax_number,
  license_number = s.license_number
WHEN NOT MATCHED THEN
  INSERT (customer_code, registered_name, tax_number, license_number)
  VALUES (s.customer_code, s.registered_name, s.tax_number, s.license_number);
`)
  state.upsertedCustomers.add(customerCode)
}

export async function ensureDist2kProduct(
  pool: Db,
  state: ImportRuntimeState,
  productCode: string,
  productSequence: number,
  productDescription: string,
) {
  if (state.upsertedProducts.has(productCode)) return
  await pool
    .request()
    .input('ProductCode', mssql.NVarChar(20), productCode)
    .input('SequenceNo', mssql.Int, productSequence)
    .input('Description', mssql.NVarChar(100), productDescription)
    .query(`
MERGE dist2k.DIM_PRODUCT WITH (HOLDLOCK) AS t
USING (SELECT @ProductCode AS product_code, @SequenceNo AS sequence_no, @Description AS description) AS s
ON t.product_code = s.product_code
WHEN MATCHED THEN UPDATE SET
  sequence_no = CASE WHEN s.sequence_no > t.sequence_no THEN s.sequence_no ELSE t.sequence_no END,
  description = CASE WHEN NULLIF(LTRIM(RTRIM(s.description)), '') IS NULL THEN t.description ELSE s.description END
WHEN NOT MATCHED THEN INSERT (product_code, sequence_no, description) VALUES (s.product_code, s.sequence_no, s.description);
`)
  state.upsertedProducts.add(productCode)
}

export async function upsertDist2kInvoice(pool: Db, state: ImportRuntimeState, inv: RawInvoice, source: SalesFileMeta) {
  const invoiceCode = (toStringOrUndef(inv.CODE) ?? '').trim()
  if (!invoiceCode) return { paymentCount: 0 }

  const customerCode = ((toStringOrUndef(inv.CUSTOMER?.CODE) ?? '').trim() || 'UNKNOWN').slice(0, 30)
  const customerName = ((toStringOrUndef(inv.CUSTOMER?.REGISTEREDNAME) ?? '').trim() || 'Unknown Customer').slice(0, 200)
  const customerTaxNumber = (toStringOrUndef(inv.CUSTOMER?.TAXNUMBER) ?? '').trim() || null
  const customerLicenseNumber = (toStringOrUndef(inv.CUSTOMER?.LICENSENUMBER) ?? '').trim() || null

  const positionCode = ((toStringOrUndef(inv.POSITION?.CODE) ?? '').trim() || 'UNKNOWN').slice(0, 20)
  const positionDescription = ((toStringOrUndef(inv.POSITION?.DESCRIPTION) ?? '').trim() || 'Unknown Position').slice(0, 100)

  await ensureDist2kPosition(pool, state, positionCode, positionDescription)
  await ensureDist2kCustomer(pool, state, customerCode, customerName, customerTaxNumber, customerLicenseNumber)

  const legalNumber = ((toStringOrUndef(inv.LEGALNUMBER) ?? '').trim() || invoiceCode).slice(0, 64)
  const status = ((toStringOrUndef(inv.STATUS) ?? '').trim() || 'I').slice(0, 1)
  const salesType = ((toStringOrUndef(inv.SALESTYPE) ?? '').trim() || 'UNKNOWN').slice(0, 20)
  const issueDate = safeDate(toStringOrUndef(inv.ISSUEDATE) ?? undefined) ?? safeDate(toStringOrUndef(inv.DUEDATE) ?? undefined) ?? new Date('1900-01-01T00:00:00Z')
  const dueDate = safeDate(toStringOrUndef(inv.DUEDATE) ?? undefined)
  const creditDays = toNumberOrUndef(inv.CREDITDAYS) ?? 0
  const netAmount = toNumberFlexible(inv.NETAMOUNT) ?? toNumberOrUndef(inv.NETAMOUNT) ?? 0
  const outstandingAmount = toNumberFlexible(inv.OUTSTANDINGAMOUNT) ?? toNumberOrUndef(inv.OUTSTANDINGAMOUNT) ?? 0
  const taxAmount = toNumberFlexible(inv.TAXAMOUNT) ?? toNumberOrUndef(inv.TAXAMOUNT) ?? 0
  const totalDiscount = toNumberFlexible(inv.TOTAL_DISCOUNT) ?? toNumberOrUndef(inv.TOTAL_DISCOUNT) ?? 0
  const isEdosRaw = toNumberOrUndef(inv.ISEDOS)
  const isEdos = typeof isEdosRaw === 'number' ? isEdosRaw !== 0 : false

  await pool
    .request()
    .input('InvoiceCode', mssql.NVarChar(60), invoiceCode.slice(0, 60))
    .input('IsEdos', mssql.Bit, isEdos)
    .input('LegalNumber', mssql.NVarChar(64), legalNumber)
    .input('Status', mssql.NVarChar(1), status)
    .input('SalesType', mssql.NVarChar(20), salesType)
    .input('IssueDate', mssql.DateTime2(0), issueDate)
    .input('DueDate', mssql.DateTime2(0), dueDate)
    .input('CreditDays', mssql.Int, creditDays)
    .input('NetAmount', mssql.Decimal(18, 4), netAmount)
    .input('OutstandingAmount', mssql.Decimal(18, 4), outstandingAmount)
    .input('TaxAmount', mssql.Decimal(18, 4), taxAmount)
    .input('TotalDiscount', mssql.Decimal(18, 4), totalDiscount)
    .input('CustomerCode', mssql.NVarChar(30), customerCode)
    .input('PositionCode', mssql.NVarChar(20), positionCode)
    .input('SourceFileName', mssql.NVarChar(260), source.fileName)
    .input('SourceFileDate', mssql.Date, source.fileDate ? new Date(source.fileDate) : null)
    .input('SourceDepotCode', mssql.NVarChar(32), source.depotCode ?? null)
    .query(`
MERGE dist2k.FACT_INVOICE WITH (HOLDLOCK) AS t
USING (SELECT
  @InvoiceCode AS invoice_code,
  @IsEdos AS is_edos,
  @LegalNumber AS legal_number,
  @Status AS status,
  @SalesType AS sales_type,
  @IssueDate AS issue_date,
  @DueDate AS due_date,
  @CreditDays AS credit_days,
  @NetAmount AS net_amount,
  @OutstandingAmount AS outstanding_amount,
  @TaxAmount AS tax_amount,
  @TotalDiscount AS total_discount,
  @CustomerCode AS customer_code,
  @PositionCode AS position_code,
  @SourceFileName AS source_file_name,
  @SourceFileDate AS source_file_date,
  @SourceDepotCode AS source_depot_code
) AS s
ON t.invoice_code = s.invoice_code
WHEN MATCHED THEN UPDATE SET
  is_edos = s.is_edos,
  legal_number = s.legal_number,
  status = s.status,
  sales_type = s.sales_type,
  issue_date = s.issue_date,
  due_date = s.due_date,
  credit_days = s.credit_days,
  net_amount = s.net_amount,
  outstanding_amount = s.outstanding_amount,
  tax_amount = s.tax_amount,
  total_discount = s.total_discount,
  customer_code = s.customer_code,
  position_code = s.position_code,
  source_file_name = s.source_file_name,
  source_file_date = s.source_file_date,
  source_depot_code = s.source_depot_code
WHEN NOT MATCHED THEN INSERT (
  invoice_code, is_edos, legal_number, status, sales_type, issue_date, due_date, credit_days,
  net_amount, outstanding_amount, tax_amount, total_discount, customer_code, position_code,
  source_file_name, source_file_date, source_depot_code
)
VALUES (
  s.invoice_code, s.is_edos, s.legal_number, s.status, s.sales_type, s.issue_date, s.due_date, s.credit_days,
  s.net_amount, s.outstanding_amount, s.tax_amount, s.total_discount, s.customer_code, s.position_code,
  s.source_file_name, s.source_file_date, s.source_depot_code
);
`)
  state.knownInvoices.add(invoiceCode.slice(0, 60))

  await pool.request().input('InvoiceCode', mssql.NVarChar(60), invoiceCode.slice(0, 60)).query('DELETE FROM dist2k.FACT_INVOICE_LINE WHERE invoice_code = @InvoiceCode')
  const invoiceLineRows: Array<{
    lineNo: number
    productCode: string
    quantity: number
    netAmount: number
    grossAmount: number
    price: number
    availability: boolean
  }> = []
  let lineNo = 1
  for (const d of Array.isArray(inv.DETAILS) ? (inv.DETAILS as RawInvoiceDetail[]) : []) {
    if (!d || typeof d !== 'object') continue
    const product = (d.PRODUCT ?? {}) as RawInvoiceDetailProduct
    const productCode = ((toStringOrUndef(product.CODE) ?? '').trim() || 'UNKNOWN_PRODUCT').slice(0, 20)
    const productDescription = ((toStringOrUndef(product.DESCRIPTION) ?? '').trim() || 'Unknown Product').slice(0, 100)
    const productSequence = toNumberOrUndef(product.SEQUENCE) ?? 0

    await ensureDist2kProduct(pool, state, productCode, productSequence, productDescription)
    invoiceLineRows.push({
      lineNo,
      productCode,
      quantity: toNumberFlexible(d.QUANTITY) ?? 0,
      netAmount: toNumberFlexible(d.NETAMOUNT) ?? 0,
      grossAmount: toNumberFlexible(d.GROSSAMOUNT) ?? 0,
      price: toNumberFlexible(d.PRICE) ?? 0,
      availability: (toNumberOrUndef(d.AVAILABILITY) ?? 1) !== 0,
    })
    lineNo += 1
  }
  if (invoiceLineRows.length > 0) {
    const lineTable = new mssql.Table('dist2k.FACT_INVOICE_LINE')
    lineTable.create = false
    lineTable.columns.add('invoice_code', mssql.NVarChar(60), { nullable: false })
    lineTable.columns.add('line_no', mssql.Int, { nullable: false })
    lineTable.columns.add('product_code', mssql.NVarChar(20), { nullable: false })
    lineTable.columns.add('quantity', mssql.Float, { nullable: false })
    lineTable.columns.add('net_amount', mssql.Decimal(18, 4), { nullable: false })
    lineTable.columns.add('gross_amount', mssql.Decimal(18, 4), { nullable: false })
    lineTable.columns.add('price', mssql.Decimal(18, 4), { nullable: false })
    lineTable.columns.add('availability', mssql.Bit, { nullable: false })
    for (const row of invoiceLineRows) {
      lineTable.rows.add(invoiceCode.slice(0, 60), row.lineNo, row.productCode, row.quantity, row.netAmount, row.grossAmount, row.price, row.availability)
    }
    await pool.request().bulk(lineTable)
  }

  await pool.request().input('InvoiceCode', mssql.NVarChar(60), invoiceCode.slice(0, 60)).query('DELETE FROM dist2k.FACT_INVOICE_PAYMENT WHERE invoice_code = @InvoiceCode')
  const paymentRows: Array<{
    paymentCode: string
    issueDate: Date | null
    amount: number
    paymentFormCode: string | null
    paymentFormDesc: string | null
  }> = []
  for (const raw of Array.isArray(inv.PAYMENTS) ? (inv.PAYMENTS as RawInvoicePayment[]) : []) {
    if (!raw || typeof raw !== 'object') continue
    const pCode = toStringOrUndef(raw.CODE)
    const pIssueDate = toStringOrUndef(raw.ISSUEDATE)
    const pAmount = toNumberFlexible(raw.AMOUNT) ?? 0
    if (pAmount <= 0) continue

    const form = (raw.PAYMENTFORM ?? raw.PAYMENT_FORM) as { CODE?: unknown; DESCRIPTION?: unknown } | undefined
    const rawFormCode = toStringOrUndef(form?.CODE)
    const rawFormDesc = toStringOrUndef(form?.DESCRIPTION)
    const isVadeli = !rawFormDesc || !rawFormDesc.trim()
    const formCode = isVadeli ? 'VADELI' : rawFormCode
    const formDesc = isVadeli ? 'Vadeli Ödeme' : rawFormDesc
    const paymentCode = computeInvoicePaymentKey(invoiceCode, { code: pCode ?? undefined, issueDate: pIssueDate ?? undefined, amount: pAmount, formCode }).slice(0, 300)

    paymentRows.push({
      paymentCode,
      issueDate: safeDate(pIssueDate ?? undefined),
      amount: pAmount,
      paymentFormCode: formCode ? formCode.slice(0, 20) : null,
      paymentFormDesc: formDesc ? formDesc.slice(0, 50) : null,
    })
  }
  if (paymentRows.length > 0) {
    const payTable = new mssql.Table('dist2k.FACT_INVOICE_PAYMENT')
    payTable.create = false
    payTable.columns.add('payment_code', mssql.NVarChar(300), { nullable: false })
    payTable.columns.add('invoice_code', mssql.NVarChar(60), { nullable: false })
    payTable.columns.add('issue_date', mssql.DateTime2(0), { nullable: true })
    payTable.columns.add('amount', mssql.Decimal(18, 4), { nullable: false })
    payTable.columns.add('paymentform_code', mssql.NVarChar(20), { nullable: true })
    payTable.columns.add('paymentform_desc', mssql.NVarChar(50), { nullable: true })
    payTable.columns.add('source_file_name', mssql.NVarChar(260), { nullable: true })
    payTable.columns.add('source_file_date', mssql.Date, { nullable: true })
    payTable.columns.add('source_depot_code', mssql.NVarChar(32), { nullable: true })
    payTable.columns.add('position_code', mssql.NVarChar(20), { nullable: true })
    payTable.columns.add('customer_code', mssql.NVarChar(30), { nullable: true })
    for (const row of paymentRows) {
      payTable.rows.add(
        row.paymentCode,
        invoiceCode.slice(0, 60),
        row.issueDate,
        row.amount,
        row.paymentFormCode,
        row.paymentFormDesc,
        source.fileName,
        source.fileDate ? new Date(source.fileDate) : null,
        source.depotCode ?? null,
        positionCode,
        customerCode,
      )
    }
    await pool.request().bulk(payTable)
  }
  const paymentCount = paymentRows.length

  return { paymentCount }
}

export async function upsertDist2kCollection(pool: Db, state: ImportRuntimeState, c: RawCollection, source: SalesFileMeta) {
  const invoiceCode = (toStringOrUndef(c.INVOICE_CODE) ?? '').trim()
  if (!invoiceCode) return false

  const customerCode = ((toStringOrUndef(c.CUSTOMER?.CODE) ?? '').trim() || 'UNKNOWN').slice(0, 30)
  const customerName = ((toStringOrUndef(c.CUSTOMER?.REGISTEREDNAME) ?? '').trim() || 'Unknown Customer').slice(0, 200)
  const customerTaxNumber = (toStringOrUndef(c.CUSTOMER?.TAXNUMBER) ?? '').trim() || null
  const customerLicenseNumber = (toStringOrUndef(c.CUSTOMER?.LICENSENUMBER) ?? '').trim() || null
  const positionCode = ((toStringOrUndef(c.POSITION?.CODE) ?? '').trim() || 'UNKNOWN').slice(0, 20)
  const positionDescription = ((toStringOrUndef(c.POSITION?.DESCRIPTION) ?? '').trim() || 'Unknown Position').slice(0, 100)

  await ensureDist2kPosition(pool, state, positionCode, positionDescription)
  await ensureDist2kCustomer(pool, state, customerCode, customerName, customerTaxNumber, customerLicenseNumber)

  const invoiceCodeNormalized = invoiceCode.slice(0, 60)

  const code = toStringOrUndef(c.CODE)
  const issueDate = toStringOrUndef(c.ISSUEDATE)
  const amount = toNumberFlexible(c.AMOUNT) ?? toNumberOrUndef(c.AMOUNT) ?? 0
  const formCode = toStringOrUndef(c.PAYMENTFORM?.CODE)
  const formDesc = toStringOrUndef(c.PAYMENTFORM?.DESCRIPTION)
  if (amount <= 0) return false
  const collectionCode = computePaymentKey(invoiceCode, { code: code ?? undefined, issueDate: issueDate ?? undefined, amount, formCode }).slice(0, 300)

  await pool
    .request()
    .input('CollectionCode', mssql.NVarChar(300), collectionCode)
    .input('InvoiceCode', mssql.NVarChar(60), invoiceCodeNormalized)
    .input('PositionCode', mssql.NVarChar(20), positionCode)
    .input('CustomerCode', mssql.NVarChar(30), customerCode)
    .input('IssueDate', mssql.DateTime2(0), safeDate(issueDate ?? undefined))
    .input('Amount', mssql.Decimal(18, 4), amount)
    .input('PaymentFormCode', mssql.NVarChar(20), formCode ? formCode.slice(0, 20) : null)
    .input('PaymentFormDesc', mssql.NVarChar(50), formDesc ? formDesc.slice(0, 50) : null)
    .input('SourceFileName', mssql.NVarChar(260), source.fileName)
    .input('SourceFileDate', mssql.Date, source.fileDate ? new Date(source.fileDate) : null)
    .input('SourceDepotCode', mssql.NVarChar(32), source.depotCode ?? null)
    .query(`
MERGE dist2k.FACT_COLLECTION WITH (HOLDLOCK) AS t
USING (SELECT
  @CollectionCode AS collection_code,
  @InvoiceCode AS invoice_code,
  @PositionCode AS position_code,
  @CustomerCode AS customer_code,
  @IssueDate AS issue_date,
  @Amount AS amount,
  @PaymentFormCode AS paymentform_code,
  @PaymentFormDesc AS paymentform_desc,
  @SourceFileName AS source_file_name,
  @SourceFileDate AS source_file_date,
  @SourceDepotCode AS source_depot_code
) AS s
ON t.collection_code = s.collection_code
WHEN MATCHED THEN UPDATE SET
  invoice_code = s.invoice_code,
  position_code = s.position_code,
  customer_code = s.customer_code,
  issue_date = s.issue_date,
  amount = s.amount,
  paymentform_code = s.paymentform_code,
  paymentform_desc = s.paymentform_desc,
  source_file_name = s.source_file_name,
  source_file_date = s.source_file_date,
  source_depot_code = s.source_depot_code
WHEN NOT MATCHED THEN INSERT (
  collection_code, invoice_code, position_code, customer_code, issue_date, amount,
  paymentform_code, paymentform_desc, source_file_name, source_file_date, source_depot_code
)
VALUES (
  s.collection_code, s.invoice_code, s.position_code, s.customer_code, s.issue_date, s.amount,
  s.paymentform_code, s.paymentform_desc, s.source_file_name, s.source_file_date, s.source_depot_code
);
`)

  return true
}
