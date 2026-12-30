import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  completeMutabakat,
  mutabakatOnayi,
  fetchManimReceipts,
  fetchImportJobStatus,
  fetchImportFiles,
  fetchMutabakat,
  fetchCashCountReceipts,
  fetchCashDeviceSettings,
  fetchMutabakatSettings,
  fetchPositionData,
  fetchPositions,
  fetchPositionRepresentatives,
  fetchBayiLiveBalances,
  type BayiLiveBalancesResponse,
  fetchIsmsBalances,
  fetchMutabakatArchive,
  fetchMutabakatArchiveItem,
  importSalesFiles,
  deletePositionRepresentative,
  saveMutabakat,
  savePositionRepresentative,
  saveInvoiceAllocationsSql,
  savePaymentAllocationsSql,
  type ManimReceiptRow,
  type MutabakatAdjustment,
  type MutabakatArchiveRow,
  type MutabakatMode,
  type MutabakatRecord,
  type ImportFileRow,
  type ImportResultFile,
  type CashCountReceipt,
  type DepotCashDeviceSetting,
  type PositionRow,
  type PositionRepresentativeRow,
  type RoleCode,
  type ScreenPermissions,
  logUiEvent,
  reopenMutabakat,
  type Cari,
} from './data/api'
import { CariSecici } from './components/CariSecici'
import { BankayaYatan } from './components/BankayaYatan'
import { GunSonuPage } from './components/GunSonuPage'
import { OnayAdimi } from './components/OnayAdimi'
import { MutabakatRaporu, type BayiFarklari, type TipDegisikligi } from './components/MutabakatRaporu'
import { NetsisPage } from './components/NetsisPage'
import { NakitPage } from './components/NakitPage'
import { FaturaKontrolPage } from './components/FaturaKontrolPage'
import { IptalPage } from './components/IptalPage'
import { YonetimPage, type YonetimBolumu } from './components/YonetimPage'
import { dekontEksigi, dekontToplami, type Dekont } from './domain/bankaEslesme'
import { depotLabel } from './domain/depo'
import { gunSonuOzeti } from './domain/gunSonu'
import { defaultPermissionsForRole, onaylayabilir, rolCoz, roleLabel } from './domain/roller'
import { faturaDosyaNakdi, faturaNakdi, tahsilatNakdi, torbaHesapla } from './domain/torba'
import { clearSessionUser, loadSessionUser, saveSessionUser, type SessionUser } from './data/local'
import { allocateGroupFifoByDue, cappedLateTransfer, computeBayiLiveBalance, type GroupMember } from './domain/bayiBalance'
import { buildUrl, historyModeFor, parseLocation, type AppPage, type NavState } from './navigation'
import {
  QUEUE_STATUS_LABEL,
  QUEUE_STATUS_ORDER,
  nextOpenPosition,
  positionQueueStatus,
  summarizeQueue,
  type QueueStatus,
} from './domain/workQueue'
import { IconPerson, IconPositions, IconReconcile, IconReport, IconTransfer, IconUpload, IconUsers, IconFaturaKontrol, IconIptal, IconNakit, IconNetsis } from './components/Icons'
import {
  transferAmount,
  type Allocation,
  allocationAmountForType,
  computePaymentKey,
  deriveInvoiceAllocations,
  derivePaymentAllocations,
  getInvoiceAllocations,
  getPaymentAllocations,
  invoiceTotalAmount,
} from './domain/allocations'
import { formatDateTr, formatDateTimeTr, formatMoney } from './domain/format'
import type { Collection, Invoice, Payment } from './domain/models'
import { PAYMENT_TYPES, type PaymentType, paymentTypeLabel } from './domain/paymentTypes'
import { Modal } from './components/Modal'
import { CashReceiptPickerModal } from './components/CashReceiptPickerModal'

type StatusType = 'success' | 'error' | 'info'

function sumAllocations(allocs: Allocation[]) {
  return allocs.reduce((s, a) => s + (a.amount ?? 0), 0)
}

function allocationSummary(allocs: Allocation[]) {
  return allocs
    .filter((a) => (a.amount ?? 0) > 0)
    .map((a) => `${paymentTypeLabel(a.type)}: ${formatMoney(a.amount)}`)
    .join(' / ')
}

const cariAlani = (c: Cari | undefined) => ({ cariKod: c?.kod, cariAd: c?.ad })
/** Kaydedilmiş düzeltmelerle ekrandakiler aynı mı? */
const duzeltmeImzasi = (l: MutabakatAdjustment[] | undefined) =>
  JSON.stringify((l ?? []).map((a) => [a.type, (a.description ?? '').trim(), Number(a.amount) || 0, a.cariKod ?? '']))

type SqlCollectionRow = Collection & { paymentKey?: string }

const BANKNOTES = [200, 100, 50, 20, 10, 5, 1] as const
type Banknote = (typeof BANKNOTES)[number]

/** Enter bir alttaki banknota geçer, Shift+Enter bir üste; son satırda kalır. */
function banknottaEnter(e: React.KeyboardEvent<HTMLInputElement>) {
  if (e.key !== 'Enter') return
  e.preventDefault()
  const l = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-banknot]'))
  const sonraki = l[l.indexOf(e.currentTarget) + (e.shiftKey ? -1 : 1)]
  sonraki?.focus()
  sonraki?.select()
}

function banknoteLabel(value: Banknote) {
  return value === 1 ? 'Nikel' : String(value)
}

function bayiCodeOf(customer: { code?: string }) {
  return (customer.code ?? '').trim() || '-'
}

/** Tahsilat ödeme şeklini sınıflar: vadeli nakit / vadeli havale / vadeli banka. */
function collectionKindOf(formCode?: string, formDescription?: string) {
  const code = String(formCode ?? '')
    .trim()
    .toUpperCase()
    .replaceAll('_', '')
  const desc = String(formDescription ?? '').trim().toLowerCase()
  if (code === 'VADETAHHAV' || code === 'VADELITAHHAV' || desc.includes('vadeli tahsilat havale')) return 'VADETAHHAV' as const
  if (
    code === 'VADETAHBANK' ||
    code === 'VADELITAHBANK' ||
    (code.startsWith('VADETAH') && code.includes('BANK')) ||
    (code.startsWith('VADELITAH') && code.includes('BANK')) ||
    desc.includes('vadeli tahsilat banka')
  )
    return 'VADETAHBANK' as const
  if (code.startsWith('VADETAH') || code.startsWith('VADELITAH') || desc.includes('vadeli tahsilat')) return 'VADETAH' as const
  return null
}

/** Manim'de Netsis'e aktarılmamış havaleler için geriye bakılacak gün sayısı. */
const MANIM_PENDING_LOOKBACK_DAYS = 14

function istanbulTodayYmd() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const byType = new Map(parts.map((p) => [p.type, p.value] as const))
  return `${byType.get('year')}-${byType.get('month')}-${byType.get('day')}`
}

function ymdShift(ymd: string, deltaDays: number) {
  const d = new Date(`${ymd}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return ymd
  d.setUTCDate(d.getUTCDate() + deltaDays)
  return d.toISOString().slice(0, 10)
}

function normalizeMatchCode(value?: string) {
  return String(value ?? '')
    .trim()
    .toLocaleUpperCase('tr-TR')
    .replace(/[^A-Z0-9]/g, '')
}

function isIncomingDirection(value?: string) {
  const raw = String(value ?? '').trim().toLocaleLowerCase('tr-TR')
  if (!raw) return true
  const normalized = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  if (['in', 'incoming', 'giris', 'gelen', 'deposit', 'credit', 'alacak'].includes(normalized)) return true
  if (['out', 'outgoing', 'cikis', 'giden', 'withdraw', 'debit', 'borc'].includes(normalized)) return false
  return true
}

function parseTrDecimalInput(value: string) {
  const normalized = String(value ?? '').trim().replace(',', '.')
  if (!normalized) return 0
  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? parsed : 0
}

function banknotesFromReceipt(value?: Record<string, number>) {
  return {
    200: Number(value?.['200'] ?? 0) || 0,
    100: Number(value?.['100'] ?? 0) || 0,
    50: Number(value?.['50'] ?? 0) || 0,
    20: Number(value?.['20'] ?? 0) || 0,
    10: Number(value?.['10'] ?? 0) || 0,
    5: Number(value?.['5'] ?? 0) || 0,
    1: Number(value?.['1'] ?? 0) || 0,
  } as Record<Banknote, number>
}

function manimIstanbulDayKey(value?: string) {
  const s = String(value ?? '').trim()
  if (!s) return ''
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) {
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(s)
    return m ? m[1] : ''
  }
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
  } catch {
    return d.toISOString().slice(0, 10)
  }
}

/** Manim gelen havalesini bayi (cari) koduna bağlar; açıklama/karşı taraf metnindeki kod önceliklidir. */
function resolveReceiptCariCode(r: ManimReceiptRow, candidateCodes: string[]) {
  const sorted = Array.from(new Set(candidateCodes.map((x) => normalizeMatchCode(x)).filter(Boolean))).sort((a, b) => b.length - a.length)
  const candidateSet = new Set(sorted)
  const explanationCode = normalizeMatchCode(r.explanation)
  const labelCode = normalizeMatchCode(r.correspondentLabel)
  const codeFromText = sorted.find((c) => explanationCode.includes(c)) ?? sorted.find((c) => labelCode.includes(c)) ?? ''
  let code = normalizeMatchCode(r.correspondentCode)
  if (codeFromText) code = codeFromText
  if (code && candidateSet.size > 0 && !candidateSet.has(code)) code = ''
  return code
}

function NetsisBalanceCell(props: {
  value: number
  dokum: {
    netsisKesin: number
    bekleyenFatura: number
    bekleyenTahsilat: number
    aktarilmamisHavale: number
    sonradanGelenHavale?: number
    grupMahsubu?: number
    grupKaynak?: string[]
  }
}) {
  const d = props.dokum
  const parts: string[] = []
  if (Math.abs(d.bekleyenFatura) >= 0.01) parts.push(`+${formatMoney(d.bekleyenFatura)} işlenmemiş fatura`)
  if (Math.abs(d.bekleyenTahsilat) >= 0.01) parts.push(`−${formatMoney(d.bekleyenTahsilat)} işlenmemiş tahsilat`)
  if (Math.abs(d.aktarilmamisHavale) >= 0.01) parts.push(`−${formatMoney(d.aktarilmamisHavale)} aktarılmamış havale`)
  if (Math.abs(Number(d.sonradanGelenHavale) || 0) >= 0.01) parts.push(`−${formatMoney(Number(d.sonradanGelenHavale))} sonradan gelen söz verilmiş havale`)
  const gm = Number(d.grupMahsubu) || 0
  if (Math.abs(gm) >= 0.01) {
    const kaynak = (d.grupKaynak ?? []).join(', ')
    parts.push(
      gm < 0
        ? `−${formatMoney(-gm)} grup mahsubu (${kaynak} fazlasından)`
        : `+${formatMoney(gm)} grup mahsubu (${kaynak} borcuna kullanıldı)`,
    )
  }
  return (
    <div className="balance-cell" title={`Netsis kayıtlı: ${formatMoney(d.netsisKesin)}${parts.length ? '\n' + parts.join('\n') : ''}`}>
      <div className="balance-value">{formatMoney(props.value)}</div>
      {parts.length > 0 ? (
        <div className="balance-note">
          Kayıtlı {formatMoney(d.netsisKesin)} {parts.join(', ')}
        </div>
      ) : null}
    </div>
  )
}

function LoginPage(props: { onLogin: (user: SessionUser) => void }) {
  const [userId, setUserId] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  return (
    <div className="page">
      <div className="login-shell">
        <div className="login-left">
          <div className="login-brand">
            <div className="login-badge">HK</div>
            <div>
              <div className="login-product">Hesap Kapatma</div>
              <div className="login-tagline">Günlük pozisyon kapatma ve mutabakat</div>
            </div>
          </div>
          <div className="login-features">
            <div className="login-feature">
              <div className="login-feature-title">Hızlı Akış</div>
              <div className="login-feature-text">Sayım fişleri, banka yatışı ve düzeltmeleri tek ekranda tamamlayın.</div>
            </div>
            <div className="login-feature">
              <div className="login-feature-title">Kontrollü Kullanım</div>
              <div className="login-feature-text">Kullanılmış sayımlar otomatik filtrelenir, hatalar azaltılır.</div>
            </div>
            <div className="login-feature">
              <div className="login-feature-title">Kayıt & İzleme</div>
              <div className="login-feature-text">Önemli bildirimler loglanır, sorunlar daha hızlı çözülür.</div>
            </div>
          </div>
        </div>

        <div className="login-right">
          <div className="login-card">
            <div className="login-card-header">
              <h2>Giriş yap</h2>
              <div className="login-subtitle">Kullanıcı adınız ve şifrenizle devam edin.</div>
            </div>
            <form className="form" onSubmit={(e) => e.preventDefault()}>
              <label>Kullanıcı</label>
              <input
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                placeholder="kullanıcı adı"
                autoComplete="username"
                spellCheck={false}
              />
              <label>Şifre</label>
              <div className="password-row">
                <input
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="şifre"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                />
                <button className="btn btn-secondary btn-icon" type="button" onClick={() => setShowPassword((v) => !v)} disabled={loading}>
                  {showPassword ? 'Gizle' : 'Göster'}
                </button>
              </div>
              <button
                className="btn btn-primary login-submit"
                type="submit"
                disabled={!userId.trim() || !password || loading}
                onClick={async () => {
                  const v = userId.trim()
                  if (!v || !password) return
                  setLoading(true)
                  setError(null)
                  try {
                    const res = await fetch('/api/auth/login', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ userName: v, password }),
                    })
                    if (!res.ok) {
                      const text = await res.text().catch(() => '')
                      throw new Error(text || `HTTP ${res.status}`)
                    }
                    const json = (await res.json()) as {
                      ok: boolean
                      userName: string
                      token?: string
                      isAdmin?: boolean
                      roleCode?: RoleCode
                      permissions?: ScreenPermissions
                    }
                    if (!json.ok || !json.token) throw new Error('Giriş başarısız')
                    const roleCode: RoleCode = rolCoz(json.roleCode)
                    const base = defaultPermissionsForRole(roleCode)
                    const p = json.permissions
                    props.onLogin({
                      userName: json.userName,
                      token: json.token,
                      isAdmin: roleCode === 'ADMIN' || Boolean(json.isAdmin),
                      roleCode,
                      permissions: {
                        canMain: typeof p?.canMain === 'boolean' ? p.canMain : base.canMain,
                        canMutabakat: typeof p?.canMutabakat === 'boolean' ? p.canMutabakat : base.canMutabakat,
                        canBayiHavaleMatch: typeof p?.canBayiHavaleMatch === 'boolean' ? p.canBayiHavaleMatch : base.canBayiHavaleMatch,
                        canPositionRepresentative:
                          typeof p?.canPositionRepresentative === 'boolean' ? p.canPositionRepresentative : base.canPositionRepresentative,
                        canNetsisAktarim: typeof p?.canNetsisAktarim === 'boolean' ? p.canNetsisAktarim : base.canNetsisAktarim,
                        canUserAdmin: typeof p?.canUserAdmin === 'boolean' ? p.canUserAdmin : roleCode === 'ADMIN',
                      },
                    })
                  } catch (e) {
                    const msg = e instanceof Error ? e.message : 'Giriş sırasında hata oluştu'
                    setError(msg)
                    logUiEvent({ userName: v, type: 'error', message: msg, context: { page: 'login' } }).catch(() => {})
                  } finally {
                    setLoading(false)
                  }
                }}
              >
                {loading ? 'Giriş yapılıyor...' : 'Giriş Yap'}
              </button>
              {error ? (
                <div className="login-error" role="alert">
                  {error}
                </div>
              ) : null}
            </form>
          </div>
        </div>
      </div>
    </div>
  )
}

function AllocationEditor(props: {
  title: string
  total: number
  allocations: Allocation[]
  onChange: (next: Allocation[]) => void
}) {
  const findCurrentSourceType = (allocs: Allocation[]) => {
    const positive = allocs.filter((a) => (Number(a.amount) || 0) > 0)
    if (positive.length === 0) return 'HAVALE' as PaymentType
    return positive.reduce((best, cur) => (cur.amount > best.amount ? cur : best)).type
  }

  const [from, setFrom] = useState<PaymentType>(findCurrentSourceType(props.allocations))
  const [to, setTo] = useState<PaymentType>('NAKIT')
  const [amount, setAmount] = useState<number>(0)

  useEffect(() => {
    const nextFrom = findCurrentSourceType(props.allocations)
    setFrom(nextFrom)
  }, [props.allocations])

  useEffect(() => {
    if (to !== from) return
    const fallback = PAYMENT_TYPES.find((t) => t !== from)
    if (fallback) setTo(fallback)
  }, [from, to])

  const onApply = () => {
    props.onChange(transferAmount(props.allocations, from, to, amount))
    setAmount(0)
  }

  return (
    <div className="allocation-editor">
      <div className="allocation-summary">
        <div>Toplam: {formatMoney(props.total)}</div>
        <div>Dağıtım: {formatMoney(sumAllocations(props.allocations))}</div>
      </div>

      <table className="mini-table">
        <thead>
          <tr>
            <th>Tip</th>
            <th>Tutar</th>
          </tr>
        </thead>
        <tbody>
          {props.allocations.map((a) => (
            <tr key={a.type}>
              <td>{paymentTypeLabel(a.type)}</td>
              <td>{formatMoney(a.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="transfer">
        <div className="transfer-row">
          <label>Kaynak (Mevcut Tip)</label>
          <select value={from} disabled>
            {PAYMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {paymentTypeLabel(t)}
              </option>
            ))}
          </select>
        </div>
        <div className="transfer-row">
          <label>Hedef</label>
          <select value={to} onChange={(e) => setTo(e.target.value as PaymentType)}>
            {PAYMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {paymentTypeLabel(t)}
              </option>
            ))}
          </select>
        </div>
        <div className="transfer-row">
          <label>Tutar</label>
          <input type="number" value={amount || ''} onChange={(e) => setAmount(Number(e.target.value))} />
        </div>
        <button className="btn btn-primary" type="button" onClick={onApply}>
          Uygula
        </button>
      </div>
    </div>
  )
}

export default function App() {
  // Açılıştaki adres (derin link / sayfa yenileme) ilk ekran durumunu belirler.
  const [initialNav] = useState(() => parseLocation(window.location))
  const [currentUser, setCurrentUser] = useState<SessionUser | null>(() => loadSessionUser())
  const [status, setStatus] = useState<{ type: StatusType; message: string } | null>(null)
  const [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const [fileInputKey, setFileInputKey] = useState(0)
  const [uploadDepotMap, setUploadDepotMap] = useState<Record<string, string>>({})
  const [uploadBulkDepot, setUploadBulkDepot] = useState('')
  const [importJobFiles, setImportJobFiles] = useState<ImportResultFile[]>([])
  const [importBusy, setImportBusy] = useState(false)
  const [importProgressPercent, setImportProgressPercent] = useState(0)
  const [page, setPage] = useState<AppPage>(initialNav.page)
  const [selectedPosition, setSelectedPosition] = useState<string | null>(initialNav.position)
  const [detailSearch, setDetailSearch] = useState('')

  const [importFiles, setImportFiles] = useState<ImportFileRow[]>([])
  const [selectedDate, setSelectedDate] = useState<string>(initialNav.date)
  const [selectedDepot, setSelectedDepot] = useState<string>(initialNav.depot)
  // Import listesi gelmeden depo seçimi doğrulanmaz (adresten gelen depo silinmesin diye).
  const [importFilesLoaded, setImportFilesLoaded] = useState(false)
  /** Veri silinince artar; aynı günün pozisyon listesi de yeniden alınır. */
  const [veriSurumu, setVeriSurumu] = useState(0)

  const [positions, setPositions] = useState<PositionRow[]>([])
  const [queueFilter, setQueueFilter] = useState<QueueStatus | 'all'>('all')
  const [importOpen, setImportOpen] = useState(false)
  /** Kendi hesabını giren temsilci: yalnızca pozisyonu ve onaya gönderme; diğer her şey sunucuda da kapalıdır. */
  const temsilciGirisi = currentUser?.roleCode === 'TEMSILCI'
  const [positionsLoading, setPositionsLoading] = useState(false)

  const [repMappings, setRepMappings] = useState<PositionRepresentativeRow[]>([])
  const [repMappingsLoading, setRepMappingsLoading] = useState(false)
  const [repSearch, setRepSearch] = useState('')
  const [repPositionCode, setRepPositionCode] = useState('')
  const [repName, setRepName] = useState('')
  const [repPhone, setRepPhone] = useState('')
  const [repCari, setRepCari] = useState<Cari | undefined>()
  const [repPositions, setRepPositions] = useState<PositionRow[]>([])
  const [allRepMappings, setAllRepMappings] = useState<PositionRepresentativeRow[]>([])

  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [collections, setCollections] = useState<SqlCollectionRow[]>([])
  const [invoiceAllocations, setInvoiceAllocations] = useState<Record<string, Allocation[]>>({})
  const [paymentAllocations, setPaymentAllocations] = useState<Record<string, Allocation[]>>({})

  const [positionTab, setPositionTab] = useState<'faturalar' | 'tahsilatlar'>('faturalar')
  const [typeFilter, setTypeFilter] = useState<PaymentType | null>(null)
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null)
  const [editingPayment, setEditingPayment] = useState<{ collection: Collection; key: string } | null>(null)
  const [mutabakatRecord, setMutabakatRecord] = useState<MutabakatRecord | null>(null)
  const [mutabakatMode, setMutabakatMode] = useState<MutabakatMode>('NAKIT')
  const [banknoteCounts, setBanknoteCounts] = useState<Record<Banknote, number>>({ 200: 0, 100: 0, 50: 0, 20: 0, 10: 0, 5: 0, 1: 0 })
  const [cashCountReceipts, setCashCountReceipts] = useState<CashCountReceipt[]>([])
  const [cashCountLoading, setCashCountLoading] = useState(false)
  const [selectedCashReceipts, setSelectedCashReceipts] = useState<CashCountReceipt[]>([])
  const [cashReceiptModalOpen, setCashReceiptModalOpen] = useState(false)
  const [cashReceiptModalDate, setCashReceiptModalDate] = useState('')
  const [cashReceiptModalReceipts, setCashReceiptModalReceipts] = useState<CashCountReceipt[]>([])
  const [cashReceiptModalLoading, setCashReceiptModalLoading] = useState(false)
  const [cashReceiptModalSelectedIds, setCashReceiptModalSelectedIds] = useState<string[]>([])
  const [raporAcik, setRaporAcik] = useState(false)
  const [raporBayileri, setRaporBayileri] = useState<{ anahtar: string; veri: BayiFarklari }>({ anahtar: '', veri: { durum: 'yukleniyor' } })
  const [dekontlar, setDekontlar] = useState<Dekont[]>([])
  const [fieldErrors, setFieldErrors] = useState<{ dekont?: string; enteredTotal?: string }>({})
  const [mutabakatAdjustments, setMutabakatAdjustments] = useState<MutabakatAdjustment[]>([])
  const [mutabakatStep, setMutabakatStep] = useState<0 | 1 | 2 | 3>(0)
  const [mutabakatCorrectionsTab, setMutabakatCorrectionsTab] = useState<'faturalar' | 'tahsilatlar'>('faturalar')
  const [mutabakatCorrectionsSearch, setMutabakatCorrectionsSearch] = useState('')

  const [yonetimBolumu, setYonetimBolumu] = useState<YonetimBolumu>('kullanicilar')
  const [cashDeviceSettings, setCashDeviceSettings] = useState<DepotCashDeviceSetting[]>([])
  const saveMutabakatDataRef = useRef<null | (() => Promise<unknown>)>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  const [helpTab, setHelpTab] = useState<'genel' | 'mutabakat' | 'nakit' | 'rapor' | 'yonetim' | 'kisayollar'>('genel')
  const [cariTotalBalancesByMatchCode, setCariTotalBalancesByMatchCode] = useState<Record<string, number>>({})
  const [cariBalancesLoading, setCariBalancesLoading] = useState(false)
  const [cariBalancesError, setCariBalancesError] = useState<string>('')
  const [ismsBalancesByMatchCode, setIsmsBalancesByMatchCode] = useState<Record<string, number>>({})
  const [ismsBalancesLoading, setIsmsBalancesLoading] = useState(false)
  const [ismsBalancesError, setIsmsBalancesError] = useState<string>('')
  const [manimUntransferredByMatchCode, setManimUntransferredByMatchCode] = useState<Record<string, number>>({})
  const [manimAfterByMatchCode, setManimAfterByMatchCode] = useState<Record<string, number>>({})
  // Netsis'e işlenmiş olduğu belge no / cari+gün+tutar ile doğrulanan kalemler
  const [netsisPostedInvoiceKeys, setNetsisPostedInvoiceKeys] = useState<Set<string>>(() => new Set())
  const [netsisPostedCollectionKeys, setNetsisPostedCollectionKeys] = useState<Set<string>>(() => new Set())
  const [bayiLiveAsOf, setBayiLiveAsOf] = useState('')
  const [bayiLiveAsOfDate, setBayiLiveAsOfDate] = useState('')
  const [bayiGroups, setBayiGroups] = useState<NonNullable<BayiLiveBalancesResponse['groups']>>([])
  const [manimPendingError, setManimPendingError] = useState('')
  const [mutabakatDiffLimitTl, setMutabakatDiffLimitTl] = useState(0.01)
  const queueSummary = useMemo(() => summarizeQueue(positions, mutabakatDiffLimitTl), [positions, mutabakatDiffLimitTl])
  const visiblePositions = useMemo(
    () => (queueFilter === 'all' ? positions : positions.filter((p) => positionQueueStatus(p, mutabakatDiffLimitTl) === queueFilter)),
    [positions, queueFilter, mutabakatDiffLimitTl],
  )
  const totalTorba = useMemo(() => positions.reduce((sum, p) => sum + (Number(p.torbaTutari) || 0), 0), [positions])
  const nextPositionCode = useMemo(() => nextOpenPosition(positions, selectedPosition, temsilciGirisi), [positions, selectedPosition, temsilciGirisi])
  const [mutabakatArchiveRows, setMutabakatArchiveRows] = useState<MutabakatArchiveRow[]>([])
  const [mutabakatArchiveLoading, setMutabakatArchiveLoading] = useState(false)
  const [mutabakatArchiveError, setMutabakatArchiveError] = useState('')
  const [mutabakatArchiveModalOpen, setMutabakatArchiveModalOpen] = useState(false)
  const [mutabakatArchiveModalTitle, setMutabakatArchiveModalTitle] = useState('')
  const [mutabakatArchiveModalText, setMutabakatArchiveModalText] = useState('')

  useEffect(() => {
    if (!currentUser) return
    fetchImportFiles({ userName: currentUser.userName })
      .then((r) => {
        if (!r.ok) throw new Error(r.message || 'Import listesi alınamadı')
        setImportFiles(r.files)
        setImportFilesLoaded(true)
        if (r.files.length > 0 && (!selectedDate || !selectedDepot)) {
          const first = r.files.find((f) => (f.fileDate ?? '').trim() && (f.depotCode ?? '').trim()) ?? r.files[0]
          setSelectedDate((first.fileDate ?? '').trim())
          setSelectedDepot((first.depotCode ?? '').trim())
        }
      })
      .catch((e) => {
        setStatus({ type: 'error', message: e instanceof Error ? e.message : 'Import listesi alınamadı' })
        setImportFiles([])
        setImportFilesLoaded(true)
      })
  }, [currentUser, selectedDate, selectedDepot])

  useEffect(() => {
    if (!currentUser) {
      setMutabakatDiffLimitTl(0.01)
      return
    }
    fetchMutabakatSettings({ userName: currentUser.userName })
      .then((r) => {
        if (!r.ok || !r.settings) return
        const next = Number(r.settings.diffLimitTl)
        if (!Number.isFinite(next) || next < 0) return
        setMutabakatDiffLimitTl(next)
      })
      .catch(() => {})
  }, [currentUser])

  useEffect(() => {
    if (!currentUser) {
      setAllRepMappings([])
      return
    }
    fetchPositionRepresentatives({ userName: currentUser.userName })
      .then((r) => {
        if (!r.ok) throw new Error(r.message || 'Temsilci eşleme listesi alınamadı')
        setAllRepMappings(r.mappings)
      })
      .catch(() => {
        setAllRepMappings([])
      })
  }, [currentUser])

  const selectedDataset = useMemo(() => {
    return { date: selectedDate || null, depot: selectedDepot || null }
  }, [selectedDate, selectedDepot])

  useEffect(() => {
    if (!status) return
    logUiEvent({
      userName: currentUser?.userName,
      type: status.type,
      message: status.message,
      context: {
        page,
        selectedDate: selectedDataset.date ?? '',
        selectedDepot: selectedDataset.depot ?? '',
        selectedPosition: selectedPosition ?? '',
        mutabakatStep,
        mutabakatMode,
      },
    }).catch(() => {})
  }, [status, currentUser?.userName, page, selectedDataset.date, selectedDataset.depot, selectedPosition, mutabakatStep, mutabakatMode])

  const dateOptions = useMemo(() => {
    const seen = new Set<string>()
    const dates: string[] = []
    for (const f of importFiles) {
      const d = (f.fileDate ?? '').trim()
      if (!d || seen.has(d)) continue
      seen.add(d)
      dates.push(d)
    }
    dates.sort((a, b) => b.localeCompare(a))
    return dates
  }, [importFiles])

  const depotOptions = useMemo(() => {
    const d = selectedDate.trim()
    if (!d) return []
    const seen = new Set<string>()
    const depots: string[] = []
    for (const f of importFiles) {
      if ((f.fileDate ?? '').trim() !== d) continue
      const depot = (f.depotCode ?? '').trim()
      if (!depot || seen.has(depot)) continue
      seen.add(depot)
      depots.push(depot)
    }
    depots.sort((a, b) => depotLabel(a).localeCompare(depotLabel(b)))
    return depots
  }, [importFiles, selectedDate])

  const allDepotOptions = useMemo(() => {
    const seen = new Set<string>()
    const depots: string[] = []
    for (const f of importFiles) {
      const depot = (f.depotCode ?? '').trim()
      if (!depot || seen.has(depot)) continue
      seen.add(depot)
      depots.push(depot)
    }
    depots.sort((a, b) => depotLabel(a).localeCompare(depotLabel(b)))
    return depots
  }, [importFiles])

  const selectedDepotCashDevice = useMemo(() => {
    const depot = (selectedDataset.depot ?? '').trim()
    if (!depot) return null
    return cashDeviceSettings.find((x) => x.depotCode === depot) ?? null
  }, [selectedDataset.depot, cashDeviceSettings])

  const selectedCashReceiptIds = useMemo(() => {
    return selectedCashReceipts.map((r) => r.receiptId)
  }, [selectedCashReceipts])

  const selectedCashDeviceIpText = useMemo(() => {
    const ips = Array.from(new Set(selectedCashReceipts.map((r) => String(r.deviceIp ?? '').trim()).filter(Boolean)))
    return ips.join(', ')
  }, [selectedCashReceipts])

  const sumBanknoteCountsFromReceipts = (receipts: CashCountReceipt[]) => {
    const totals: Record<Banknote, number> = { 200: 0, 100: 0, 50: 0, 20: 0, 10: 0, 5: 0, 1: 0 }
    for (const r of receipts) {
      const bn = banknotesFromReceipt(r.banknoteCounts)
      for (const d of BANKNOTES) totals[d] = (totals[d] ?? 0) + (bn[d] ?? 0)
    }
    return totals
  }

  useEffect(() => {
    if (!importFilesLoaded) return
    if (!selectedDate.trim()) {
      if (selectedDepot) setSelectedDepot('')
      return
    }
    if (depotOptions.length === 0) {
      if (selectedDepot) setSelectedDepot('')
      return
    }
    if (!selectedDepot || !depotOptions.includes(selectedDepot)) {
      setSelectedDepot(depotOptions[0])
    }
  }, [importFilesLoaded, selectedDate, depotOptions, selectedDepot])

  // Uzun bir ekranın sonundan geçilince yeni ekran da ortasından açılmasın.
  useEffect(() => { window.scrollTo(0, 0) }, [page, selectedPosition, mutabakatStep])

  useEffect(() => {
    if (!currentUser) return
    if (!selectedDataset.date || !selectedDataset.depot) {
      setPositions([])
      setPositionsLoading(false)
      return
    }
    setPositionsLoading(true)
    fetchPositions({ date: selectedDataset.date, depot: selectedDataset.depot })
      .then((r) => {
        if (!r.ok) throw new Error(r.message || 'Pozisyonlar alınamadı')
        setPositions(r.positions)
      })
      .catch((e) => {
        setStatus({ type: 'error', message: e instanceof Error ? e.message : 'Pozisyonlar alınamadı' })
        setPositions([])
      })
      .finally(() => setPositionsLoading(false))
  }, [currentUser, selectedDataset.date, selectedDataset.depot, veriSurumu])

  useEffect(() => {
    if (!currentUser) return
    // Yeni pozisyonun verisi gelene kadar öncekinin faturaları ve torbası ekranda kalmasın.
    setInvoices([])
    setCollections([])
    setInvoiceAllocations({})
    setPaymentAllocations({})
    if (!selectedPosition) return
    let gecerli = true
    setStatus({ type: 'info', message: 'Pozisyon verisi alınıyor...' })
    fetchPositionData(selectedPosition, { date: selectedDataset.date, depot: selectedDataset.depot })
      .then((r) => {
        if (!gecerli) return
        if (!r.ok) throw new Error(r.message || 'Pozisyon verisi alınamadı')
        const inv = r.invoices as Invoice[]
        const col = r.collections as SqlCollectionRow[]

        const invAlloc = Object.fromEntries(
          Object.entries(r.invoiceAllocations ?? {}).map(([k, v]) => [k, (Array.isArray(v) ? (v as Allocation[]) : [])]),
        ) as Record<string, Allocation[]>
        const payAlloc = Object.fromEntries(
          Object.entries(r.paymentAllocations ?? {}).map(([k, v]) => [k, (Array.isArray(v) ? (v as Allocation[]) : [])]),
        ) as Record<string, Allocation[]>

        setInvoices(inv)
        setCollections(col)
        setInvoiceAllocations(invAlloc)
        setPaymentAllocations(payAlloc)
        setStatus(null)
      })
      .catch((e) => {
        if (gecerli) setStatus({ type: 'error', message: e instanceof Error ? e.message : 'Pozisyon verisi alınamadı' })
      })
    return () => {
      gecerli = false
    }
  }, [currentUser, selectedPosition, selectedDataset.date, selectedDataset.depot])

  useEffect(() => {
    if (!currentUser) {
      setCashDeviceSettings([])
      return
    }
    fetchCashDeviceSettings({ userName: currentUser.userName })
      .then((r) => {
        if (!r.ok) throw new Error(r.message || 'Cihaz ayarlari alinamadi')
        setCashDeviceSettings(r.settings)
      })
      .catch(() => {
        setCashDeviceSettings([])
      })
  }, [currentUser, setCashDeviceSettings])

  useEffect(() => {
    const isCashEnabled = (mutabakatMode === 'NAKIT' || mutabakatMode === 'KARMA') && !temsilciGirisi
    if (!isCashEnabled) {
      setCashCountReceipts([])
      setSelectedCashReceipts([])
      setCashReceiptModalOpen(false)
      setCashReceiptModalSelectedIds([])
      setCashReceiptModalReceipts([])
      return
    }
    if (mutabakatStep !== 0) {
      setCashCountReceipts([])
      return
    }
    if (!currentUser || !selectedDataset.date || !selectedDataset.depot || !selectedPosition) return
    const date = selectedDataset.date
    const depot = selectedDataset.depot
    const excludeSourceFileDate = date
    const excludeDepot = depot
    const excludePosition = selectedPosition
    let alive = true
    const load = async () => {
      setCashCountLoading(true)
      const r = await fetchCashCountReceipts({
        userName: currentUser.userName,
        date,
        depot,
        position: selectedPosition,
        excludeSourceFileDate,
        excludeDepot,
        excludePosition,
      })
      if (!alive) return
      if (!r.ok) {
        setCashCountReceipts([])
        setStatus({ type: 'error', message: r.message || 'Kisan sayimlari alinamadi' })
        setCashCountLoading(false)
        return
      }
      setCashCountReceipts(r.receipts)
      setCashCountLoading(false)
    }
    load().catch(() => {})
    return () => {
      alive = false
    }
  }, [mutabakatMode, mutabakatStep, currentUser, temsilciGirisi, selectedDataset.date, selectedDataset.depot, selectedPosition])

  useEffect(() => {
    setCashCountReceipts([])
    setSelectedCashReceipts([])
    setCashReceiptModalOpen(false)
    setCashReceiptModalSelectedIds([])
    setCashReceiptModalReceipts([])
  }, [selectedDataset.date, selectedDataset.depot, selectedPosition])

  useEffect(() => {
    if (!cashReceiptModalOpen) return
    if (!currentUser) return
    if (!cashReceiptModalDate || !selectedDataset.depot || !selectedPosition || !selectedDataset.date) return
    const depot = selectedDataset.depot
    const excludeSourceFileDate = selectedDataset.date
    const excludeDepot = selectedDataset.depot
    const excludePosition = selectedPosition
    let alive = true
    const load = async () => {
      setCashReceiptModalLoading(true)
      const r = await fetchCashCountReceipts({
        userName: currentUser.userName,
        date: cashReceiptModalDate,
        depot,
        position: selectedPosition,
        excludeSourceFileDate,
        excludeDepot,
        excludePosition,
      })
      if (!alive) return
      if (!r.ok) {
        setCashReceiptModalReceipts([])
        setStatus({ type: 'error', message: r.message || 'Kisan sayimlari alinamadi' })
        setCashReceiptModalLoading(false)
        return
      }
      setCashReceiptModalReceipts(r.receipts)
      setCashReceiptModalLoading(false)
    }
    load().catch(() => {})
    return () => {
      alive = false
    }
  }, [cashReceiptModalOpen, cashReceiptModalDate, currentUser, selectedDataset.depot, selectedDataset.date, selectedPosition])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (cashReceiptModalOpen) {
          e.preventDefault()
          setCashReceiptModalOpen(false)
        }
        if (editingInvoice) {
          e.preventDefault()
          setEditingInvoice(null)
        }
        if (editingPayment) {
          e.preventDefault()
          setEditingPayment(null)
        }
      }
      const key = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && key === 's') {
        if (page === 'mutabakat' && mutabakatStep === 3) {
          e.preventDefault()
          saveMutabakatDataRef.current?.().catch(() => {})
        }
      }
      if ((e.ctrlKey || e.metaKey) && key === 'f') {
        if (cashReceiptModalOpen) {
          e.preventDefault()
          const el = document.getElementById('cash-receipt-search') as HTMLInputElement | null
          el?.focus()
          el?.select()
        }
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [cashReceiptModalOpen, editingInvoice, editingPayment, mutabakatStep, page])

  const pozisyonAnahtari = selectedPosition && selectedDataset.date && selectedDataset.depot ? `${selectedDataset.date}|${selectedDataset.depot}|${selectedPosition}` : ''
  // Geç gelen cevap, bu sırada geçilmiş başka bir pozisyonun üstüne yazmasın.
  const acikPozisyonRef = useRef(pozisyonAnahtari)
  useEffect(() => {
    acikPozisyonRef.current = pozisyonAnahtari
  }, [pozisyonAnahtari])
  const kayitUygula = (r: MutabakatRecord) => {
    if (acikPozisyonRef.current === `${r.sourceFileDate}|${r.depotCode}|${r.positionCode}`) setMutabakatRecord(r)
  }

  useEffect(() => {
    setMutabakatRecord(null)
    if (!currentUser || !selectedPosition || !selectedDataset.date || !selectedDataset.depot) return
    let gecerli = true
    fetchMutabakat({ date: selectedDataset.date, depot: selectedDataset.depot, position: selectedPosition })
      .then((r) => {
        if (!r.ok) throw new Error(r.message || 'Mutabakat bilgisi alınamadı')
        if (gecerli) setMutabakatRecord(r.record)
      })
      .catch((e) => {
        if (gecerli) setStatus({ type: 'error', message: `Kayıtlı mutabakat okunamadı, sayfayı yenileyin: ${e instanceof Error ? e.message : ''}` })
      })
    return () => {
      gecerli = false
    }
  }, [currentUser, selectedPosition, selectedDataset.date, selectedDataset.depot])

  useEffect(() => {
    if (!currentUser) return
    if (page !== 'position-representative') return
    setRepMappingsLoading(true)
    Promise.all([fetchPositionRepresentatives({ userName: currentUser.userName }), fetchPositions()])
      .then(([m, p]) => {
        if (!m.ok) throw new Error(m.message || 'Eşleme listesi alınamadı')
        if (!p.ok) throw new Error(p.message || 'Pozisyon listesi alınamadı')
        setRepMappings(m.mappings)
        setAllRepMappings(m.mappings)
        setRepPositions(p.positions)
      })
      .catch((e) => {
        setStatus({ type: 'error', message: e instanceof Error ? e.message : 'Eşleme listesi alınamadı' })
        setRepMappings([])
        setRepPositions([])
      })
      .finally(() => setRepMappingsLoading(false))
  }, [currentUser, page])

  const filteredRepMappings = useMemo(() => {
    const q = repSearch.trim().toLowerCase()
    if (!q) return repMappings
    return repMappings.filter((m) => `${m.positionCode} ${m.representativeName} ${m.phoneNumber}`.toLowerCase().includes(q))
  }, [repMappings, repSearch])

  const selectedRepresentativeName = useMemo(() => {
    if (!selectedPosition) return ''
    const row = allRepMappings.find((m) => m.positionCode === selectedPosition)
    return (row?.representativeName ?? '').trim()
  }, [allRepMappings, selectedPosition])
  const representativeByPositionCode = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of allRepMappings) {
      const code = (row.positionCode ?? '').trim()
      if (!code) continue
      map.set(code, (row.representativeName ?? '').trim())
    }
    return map
  }, [allRepMappings])

  const temsilciCarisi = (pozisyon: string | null): Cari | undefined => {
    const m = allRepMappings.find((x) => x.positionCode === (pozisyon ?? '').trim())
    return m?.cariKod ? { kod: m.cariKod, ad: m.cariAd ?? '' } : undefined
  }

  const effectivePermissions = currentUser?.permissions ?? defaultPermissionsForRole('SHEF')
  const canMainPage = effectivePermissions.canMain
  const canMutabakatPage = effectivePermissions.canMutabakat
  const canBayiHavaleMatchPage = effectivePermissions.canBayiHavaleMatch
  const canPositionRepresentativePage = effectivePermissions.canPositionRepresentative
  const canNetsisPage = effectivePermissions.canNetsisAktarim
  const canUserAdminPage = currentUser?.roleCode === 'ADMIN'
  const canReportPage = canMutabakatPage && !temsilciGirisi
  const canNakitPage = currentUser != null && onaylayabilir(currentUser.roleCode)

  useEffect(() => {
    if (!currentUser) return
    const allowedPages: AppPage[] = []
    if (canMainPage) allowedPages.push('main')
    if (canMutabakatPage) allowedPages.push('mutabakat')
    if (canBayiHavaleMatchPage) allowedPages.push('bayi-havale-match')
    if (canReportPage) allowedPages.push('end-of-day-report', 'iptal', 'fatura-kontrol')
    if (canNakitPage) allowedPages.push('nakit')
    if (canPositionRepresentativePage) allowedPages.push('position-representative')
    if (canNetsisPage) allowedPages.push('netsis')
    if (canUserAdminPage) allowedPages.push('user-admin')
    if (allowedPages.length === 0) {
      onLogout()
      return
    }
    if (!allowedPages.includes(page)) {
      setPage(allowedPages[0])
    }
  }, [currentUser, page, canMainPage, canMutabakatPage, canReportPage, canBayiHavaleMatchPage, canPositionRepresentativePage, canNetsisPage, canNakitPage, canUserAdminPage])

  // --- Adres çubuğu senkronizasyonu -------------------------------------
  const navState: NavState = useMemo(
    () => ({ page, date: selectedDate, depot: selectedDepot, position: selectedPosition }),
    [page, selectedDate, selectedDepot, selectedPosition],
  )
  const lastNavRef = useRef<NavState>(navState)

  const applyNavState = useCallback((nav: NavState) => {
    setPage(nav.page)
    setSelectedPosition(nav.position)
    if (nav.date) {
      setSelectedDate(nav.date)
      setSelectedDepot(nav.depot)
    }
    if (nav.page === 'mutabakat') setMutabakatStep(0)
    setTypeFilter(null)
    setDetailSearch('')
  }, [])

  useEffect(() => {
    if (!currentUser) return
    const url = buildUrl(navState)
    const current = window.location.pathname + window.location.search
    if (url !== current) {
      if (historyModeFor(lastNavRef.current, navState) === 'push') window.history.pushState(null, '', url)
      else window.history.replaceState(null, '', url)
    }
    lastNavRef.current = navState
  }, [currentUser, navState])

  useEffect(() => {
    const onPopState = () => {
      const nav = parseLocation(window.location)
      // Geri/ileri ile gelinen durum yeni geçmiş kaydı açmasın.
      lastNavRef.current = { ...nav, date: nav.date || selectedDate, depot: nav.date ? nav.depot : selectedDepot }
      applyNavState(nav)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [applyNavState, selectedDate, selectedDepot])

  const onLogin = (user: SessionUser) => {
    saveSessionUser(user)
    // Girişten önce açılmak istenen adrese (derin link) git.
    const nav = parseLocation(window.location)
    lastNavRef.current = nav
    applyNavState(nav)
    setCurrentUser(user)
  }

  const onLogout = () => {
    clearSessionUser()
    setCurrentUser(null)
    setSelectedPosition(null)
    setPage('main')
    setStatus(null)
  }

  useEffect(() => {
    if (selectedFiles.length === 0) {
      setUploadDepotMap({})
      setUploadBulkDepot('')
      return
    }
    setUploadDepotMap((prev) => {
      const next: Record<string, string> = {}
      for (const f of selectedFiles) {
        // 20261221_DIST2K_SALES.json → DIST2K
        next[f.name] = (prev[f.name] ?? '').trim() || (/^\d{8}_([A-Z0-9]+)_SALES\.json$/i.exec(f.name)?.[1].toUpperCase() ?? '')
      }
      return next
    })
  }, [selectedFiles])

  const onUpload = async () => {
    if (!currentUser) return
    if (selectedFiles.length === 0) {
      setStatus({ type: 'error', message: 'Lütfen bir JSON dosyası seçin' })
      return
    }

    const missing = selectedFiles
      .map((f) => f.name)
      .filter((name) => !(uploadDepotMap[name] ?? '').trim())
    if (missing.length > 0) {
      setStatus({ type: 'error', message: `Depo seçimi zorunlu: ${missing.join(', ')}` })
      return
    }

    setImportBusy(true)
    setImportProgressPercent(0)
    setStatus({ type: 'info', message: `Yükleme kuyruğa alınıyor: ${selectedFiles.length} dosya` })
    setImportJobFiles([])
    try {
      const started = await importSalesFiles({ userName: currentUser.userName, files: selectedFiles, depotMap: uploadDepotMap })
      if (!started.ok || !started.jobId) throw new Error(started.message || 'Import kuyruğa alınamadı')

      let finished: Awaited<ReturnType<typeof fetchImportJobStatus>>['job'] | undefined
      for (let i = 0; i < 2400; i += 1) {
        const statusRes = await fetchImportJobStatus({ userName: currentUser.userName, jobId: started.jobId })
        if (!statusRes.ok || !statusRes.job) throw new Error(statusRes.message || 'Import durumu alınamadı')
        const job = statusRes.job
        setImportJobFiles(job.files ?? [])
        if (job.status === 'queued' || job.status === 'running') {
          const done = (job.files ?? []).reduce((s, f) => {
            return s + (f.positions ?? []).reduce((p, x) => p + x.processedInvoices + x.processedCollections, 0)
          }, 0)
          const total = (job.files ?? []).reduce((s, f) => {
            return s + (f.positions ?? []).reduce((p, x) => p + x.totalInvoices + x.totalCollections, 0)
          }, 0)
          const percent = total > 0 ? Math.round((done * 100) / total) : 0
          setImportProgressPercent(percent)
          const current = job.currentFileName ? ` (${job.currentFileName})` : ''
          setStatus({
            type: 'info',
            message: `Import çalışıyor: ${percent}% - ${job.processedFiles}/${job.totalFiles} dosya${current}`,
          })
          await new Promise((resolve) => window.setTimeout(resolve, 1500))
          continue
        }
        finished = job
        break
      }
      if (!finished) throw new Error('Import zaman aşımına uğradı, lütfen job durumunu kontrol edin')
      if (finished.status === 'failed') throw new Error(finished.errorMessage || 'Import başarısız')

      const imported = finished.files.filter((f) => !f.skipped)
      setImportProgressPercent(100)
      const pozisyonlar = finished.files.flatMap((f) => f.positions ?? [])
      const say = (durum: string) => pozisyonlar.filter((p) => p.status === durum).length
      const parcalar = (
        [
          [say('imported'), 'yeni'],
          [say('updated'), 'güncellendi'],
          [say('same'), 'aynı'],
          [say('locked'), 'kapalı (güncellenmedi)'],
          [say('failed'), 'yüklenemedi'],
        ] as Array<[number, string]>
      ).filter(([n]) => n > 0)
      const eksik = finished.files.flatMap((f) => f.missingPositions ?? [])
      const kapaliKayit = finished.files.reduce((s, f) => s + (f.lockedRecordCount ?? 0), 0)
      const successMessage =
        `Pozisyonlar: ${parcalar.map(([n, ad]) => `${n} ${ad}`).join(', ')}` +
        (kapaliKayit > 0 ? `. ${kapaliKayit} kayıt kapanmış başka bir hesapta olduğu için alınmadı` : '') +
        (eksik.length > 0 ? `. Yeni dosyada olmayan pozisyonlar korundu: ${eksik.join(', ')}` : '')
      setStatus({
        // Alınmayan veri varsa uyarı kendiliğinden kapanmaz.
        type: say('failed') + say('locked') + kapaliKayit > 0 ? 'error' : 'success',
        message: successMessage,
      })
      const list = await fetchImportFiles({ userName: currentUser.userName })
      if (list.ok) {
        setImportFiles(list.files)
        const firstImported = imported[0] ?? finished.files[0]
        if (firstImported?.fileDate) {
          const nextDate = (firstImported.fileDate ?? '').trim()
          const nextDepot = (firstImported.depotCode ?? '').trim()
          if (nextDate) setSelectedDate(nextDate)
          if (nextDepot) setSelectedDepot(nextDepot)
          if (nextDate && nextDepot) {
            setPositionsLoading(true)
            fetchPositions({ date: nextDate, depot: nextDepot })
              .then((r) => {
                if (!r.ok) throw new Error(r.message || 'Pozisyonlar alınamadı')
                setPositions(r.positions)
              })
              .catch((e) => {
                setStatus({ type: 'error', message: e instanceof Error ? e.message : 'Pozisyonlar alınamadı' })
                setPositions([])
              })
              .finally(() => setPositionsLoading(false))
          }
        }
      }
      window.setTimeout(() => {
        setStatus((prev) => {
          if (!prev) return prev
          if (prev.type === 'success' && prev.message === successMessage) return null
          return prev
        })
      }, 2500)
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Import sırasında hata oluştu'
      setStatus({ type: 'error', message: msg })
    } finally {
      setImportBusy(false)
    }

    setSelectedFiles([])
    setUploadDepotMap({})
    setUploadBulkDepot('')
    setFileInputKey((k) => k + 1)
  }

  const positionInvoices = useMemo(() => invoices, [invoices])
  const positionCollections = useMemo(() => collections, [collections])

  const emptyTotals = () => Object.fromEntries(PAYMENT_TYPES.map((t) => [t, 0])) as Record<PaymentType, number>

  const totalsByTypeInvoices = useMemo(() => {
    const totals = emptyTotals()
    for (const inv of positionInvoices) {
      const allocs = getInvoiceAllocations(inv, invoiceAllocations)
      for (const t of PAYMENT_TYPES) totals[t] += allocationAmountForType(allocs, t)
    }
    return totals
  }, [positionInvoices, invoiceAllocations])

  const totalsByTypePayments = useMemo(() => {
    const totals = emptyTotals()
    for (const c of positionCollections) {
      const key = c.paymentKey ?? computePaymentKey(c.invoiceCode ?? '', c)
      const allocs = getPaymentAllocations(key, c, paymentAllocations)
      for (const t of PAYMENT_TYPES) totals[t] += allocationAmountForType(allocs, t)
    }
    return totals
  }, [positionCollections, paymentAllocations])

  const invoiceTotal = useMemo(() => positionInvoices.reduce((s, i) => s + invoiceTotalAmount(i), 0), [positionInvoices])
  const discountTotalAll = useMemo(() => positionInvoices.reduce((s, i) => s + (i.totalDiscount ?? 0), 0), [positionInvoices])
  const paymentTotal = useMemo(() => positionCollections.reduce((s, c) => s + (c.amount ?? 0), 0), [positionCollections])

  const havaleInvoicesByBayi = useMemo(() => {
    const totals = new Map<string, { bayi: string; bayiKodu: string; total: number }>()
    for (const inv of positionInvoices) {
      const amount = allocationAmountForType(getInvoiceAllocations(inv, invoiceAllocations), 'HAVALE')
      if (amount <= 0) continue
      const name = (inv.customer.registeredName ?? '').trim() || '-'
      const bayiKodu = bayiCodeOf(inv.customer)
      const key = `${bayiKodu}__${name}`
      const prev = totals.get(key)
      if (!prev) {
        totals.set(key, { bayi: name, bayiKodu, total: amount })
      } else {
        totals.set(key, { ...prev, total: prev.total + amount })
      }
    }
    return Array.from(totals.values()).sort((a, b) => {
      const byName = a.bayi.localeCompare(b.bayi, 'tr', { sensitivity: 'base' })
      if (byName !== 0) return byName
      return a.bayiKodu.localeCompare(b.bayiKodu, 'tr', { sensitivity: 'base' })
    })
  }, [positionInvoices, invoiceAllocations])

  const invoiceVadeliTotalByMatchCode = useMemo(() => {
    const totals: Record<string, number> = {}
    for (const inv of positionInvoices) {
      const allocs = getInvoiceAllocations(inv, invoiceAllocations)
      const amount = allocationAmountForType(allocs, 'VADELI')
      if (amount <= 0) continue
      const bayiKodu = bayiCodeOf(inv.customer)
      const key = normalizeMatchCode(bayiKodu)
      if (!key) continue
      totals[key] = (totals[key] ?? 0) + amount
    }
    return totals
  }, [positionInvoices, invoiceAllocations])

  const tahsilatVadeliByMatchCode = useMemo(() => {
    const totals: Record<string, number> = {}
    const kindOf = (formCode?: string, formDescription?: string) => {
      const code = String(formCode ?? '')
        .trim()
        .toUpperCase()
        .replaceAll('_', '')
      const desc = String(formDescription ?? '').trim().toLowerCase()
      if (code === 'VADETAHHAV' || code === 'VADELITAHHAV' || desc.includes('vadeli tahsilat havale')) return 'VADETAHHAV' as const
      if (
        code === 'VADETAHBANK' ||
        code === 'VADELITAHBANK' ||
        (code.startsWith('VADETAH') && code.includes('BANK')) ||
        (code.startsWith('VADELITAH') && code.includes('BANK')) ||
        desc.includes('vadeli tahsilat banka')
      )
        return 'VADETAHBANK' as const
      if (code.startsWith('VADETAH') || code.startsWith('VADELITAH') || desc.includes('vadeli tahsilat')) return 'VADETAH' as const
      return null
    }
    for (const c of positionCollections) {
      const kind = kindOf(c.paymentFormCode, c.paymentFormDescription)
      if (kind !== 'VADETAH') continue
      const amount = Number(c.amount) || 0
      if (amount <= 0) continue
      const key = normalizeMatchCode(bayiCodeOf(c.customer))
      if (!key) continue
      totals[key] = (totals[key] ?? 0) + amount
    }
    return totals
  }, [positionCollections])

  const tahsilatVadeliHavaleByMatchCode = useMemo(() => {
    const totals: Record<string, number> = {}
    const kindOf = (formCode?: string, formDescription?: string) => {
      const code = String(formCode ?? '')
        .trim()
        .toUpperCase()
        .replaceAll('_', '')
      const desc = String(formDescription ?? '').trim().toLowerCase()
      if (code === 'VADETAHHAV' || code === 'VADELITAHHAV' || desc.includes('vadeli tahsilat havale')) return 'VADETAHHAV' as const
      if (
        code === 'VADETAHBANK' ||
        code === 'VADELITAHBANK' ||
        (code.startsWith('VADETAH') && code.includes('BANK')) ||
        (code.startsWith('VADELITAH') && code.includes('BANK')) ||
        desc.includes('vadeli tahsilat banka')
      )
        return 'VADETAHBANK' as const
      if (code.startsWith('VADETAH') || code.startsWith('VADELITAH') || desc.includes('vadeli tahsilat')) return 'VADETAH' as const
      return null
    }
    for (const c of positionCollections) {
      const kind = kindOf(c.paymentFormCode, c.paymentFormDescription)
      if (kind !== 'VADETAHHAV') continue
      const amount = Number(c.amount) || 0
      if (amount <= 0) continue
      const key = normalizeMatchCode(bayiCodeOf(c.customer))
      if (!key) continue
      totals[key] = (totals[key] ?? 0) + amount
    }
    return totals
  }, [positionCollections])

  const tahsilatVadeliBankaByMatchCode = useMemo(() => {
    const totals: Record<string, number> = {}
    const kindOf = (formCode?: string, formDescription?: string) => {
      const code = String(formCode ?? '')
        .trim()
        .toUpperCase()
        .replaceAll('_', '')
      const desc = String(formDescription ?? '').trim().toLowerCase()
      if (code === 'VADETAHHAV' || code === 'VADELITAHHAV' || desc.includes('vadeli tahsilat havale')) return 'VADETAHHAV' as const
      if (
        code === 'VADETAHBANK' ||
        code === 'VADELITAHBANK' ||
        (code.startsWith('VADETAH') && code.includes('BANK')) ||
        (code.startsWith('VADELITAH') && code.includes('BANK')) ||
        desc.includes('vadeli tahsilat banka')
      )
        return 'VADETAHBANK' as const
      if (code.startsWith('VADETAH') || code.startsWith('VADELITAH') || desc.includes('vadeli tahsilat')) return 'VADETAH' as const
      return null
    }
    for (const c of positionCollections) {
      const kind = kindOf(c.paymentFormCode, c.paymentFormDescription)
      if (kind !== 'VADETAHBANK') continue
      const amount = Number(c.amount) || 0
      if (amount <= 0) continue
      const key = normalizeMatchCode(bayiCodeOf(c.customer))
      if (!key) continue
      totals[key] = (totals[key] ?? 0) + amount
    }
    return totals
  }, [positionCollections])

  const vadeliTahsilatHavaleleriByBayi = useMemo(() => {
    const totals = new Map<string, { bayi: string; bayiKodu: string; total: number }>()
    for (const c of positionCollections) {
      const key = c.paymentKey ?? computePaymentKey(c.invoiceCode ?? '', c)
      const allocs = getPaymentAllocations(key, c, paymentAllocations)
      const amount = allocationAmountForType(allocs, 'VADETAHHAV')
      if (amount <= 0) continue
      const name = (c.customer.registeredName ?? '').trim() || '-'
      const bayiKodu = bayiCodeOf(c.customer)
      const rowKey = `${bayiKodu}__${name}`
      const prev = totals.get(rowKey)
      if (!prev) {
        totals.set(rowKey, { bayi: name, bayiKodu, total: amount })
      } else {
        totals.set(rowKey, { ...prev, total: prev.total + amount })
      }
    }
    return Array.from(totals.values()).sort((a, b) => {
      const byName = a.bayi.localeCompare(b.bayi, 'tr', { sensitivity: 'base' })
      if (byName !== 0) return byName
      return a.bayiKodu.localeCompare(b.bayiKodu, 'tr', { sensitivity: 'base' })
    })
  }, [positionCollections, paymentAllocations])

  const havaleVadeliByBayiRows = useMemo(() => {
    const uniq = new Map<string, { bayiKodu: string; bayi: string }>()
    const kindOf = (formCode?: string, formDescription?: string) => {
      const code = String(formCode ?? '')
        .trim()
        .toUpperCase()
        .replaceAll('_', '')
      const desc = String(formDescription ?? '').trim().toLowerCase()
      if (code === 'VADETAHHAV' || code === 'VADELITAHHAV' || desc.includes('vadeli tahsilat havale')) return 'VADETAHHAV' as const
      if (
        code === 'VADETAHBANK' ||
        code === 'VADELITAHBANK' ||
        (code.startsWith('VADETAH') && code.includes('BANK')) ||
        (code.startsWith('VADELITAH') && code.includes('BANK')) ||
        desc.includes('vadeli tahsilat banka')
      )
        return 'VADETAHBANK' as const
      if (code.startsWith('VADETAH') || code.startsWith('VADELITAH') || desc.includes('vadeli tahsilat')) return 'VADETAH' as const
      return null
    }

    for (const inv of positionInvoices) {
      const allocs = getInvoiceAllocations(inv, invoiceAllocations)
      const havale = allocationAmountForType(allocs, 'HAVALE')
      const vadeli = allocationAmountForType(allocs, 'VADELI')
      if (havale <= 0 && vadeli <= 0) continue
      const bayiKodu = bayiCodeOf(inv.customer)
      const bayi = (inv.customer.registeredName ?? '').trim() || '-'
      uniq.set(`${bayiKodu}__${bayi}`, { bayiKodu, bayi })
    }

    for (const c of positionCollections) {
      const kind = kindOf(c.paymentFormCode, c.paymentFormDescription)
      if (!kind) continue
      const bayiKodu = bayiCodeOf(c.customer)
      const bayi = (c.customer.registeredName ?? '').trim() || '-'
      uniq.set(`${bayiKodu}__${bayi}`, { bayiKodu, bayi })
    }

    return Array.from(uniq.values()).sort((a, b) => {
      const byName = a.bayi.localeCompare(b.bayi, 'tr', { sensitivity: 'base' })
      if (byName !== 0) return byName
      return a.bayiKodu.localeCompare(b.bayiKodu, 'tr', { sensitivity: 'base' })
    })
  }, [positionInvoices, invoiceAllocations, positionCollections])

  const ymdAddDays = (ymd: string, deltaDays: number) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd ?? '').trim())
    if (!m) return ''
    const yyyy = Number(m[1])
    const mm = Number(m[2])
    const dd = Number(m[3])
    if (!Number.isFinite(yyyy) || !Number.isFinite(mm) || !Number.isFinite(dd)) return ''
    const d = new Date(Date.UTC(yyyy, mm - 1, dd))
    if (Number.isNaN(d.getTime())) return ''
    d.setUTCDate(d.getUTCDate() + deltaDays)
    return d.toISOString().slice(0, 10)
  }

  const ismsBalanceAsOfDate = useMemo(() => {
    const mutabakatYmd = String(selectedDataset.date ?? '').trim()
    if (!mutabakatYmd) return ''
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(mutabakatYmd)
    if (!m) return ''
    const yyyy = Number(m[1])
    const mm = Number(m[2])
    const dd = Number(m[3])
    if (!Number.isFinite(yyyy) || !Number.isFinite(mm) || !Number.isFinite(dd)) return ''
    const d = new Date(Date.UTC(yyyy, mm - 1, dd))
    if (Number.isNaN(d.getTime())) return ''
    const day = d.getUTCDay()
    const delta = day === 1 ? -2 : -1
    return ymdAddDays(mutabakatYmd, delta)
  }, [selectedDataset.date])
  const cariBalanceCodesKey = useMemo(() => {
    const uniq = new Set<string>()
    for (const r of havaleVadeliByBayiRows) {
      const code = String(r.bayiKodu ?? '').trim()
      if (code) uniq.add(code)
    }
    return Array.from(uniq.values()).sort((a, b) => a.localeCompare(b, 'tr', { sensitivity: 'base' })).join('|')
  }, [havaleVadeliByBayiRows])

  // Netsis kesin bakiye + Netsis'e işlenmiş kalemler + Manim'de aktarılmamış havaleler (tek seferde)
  /** Mutabakat bugüne aitse anlık, geçmiş bir güne aitse o günün sonu. */
  const bayiAsOfFor = (mutabakatYmd?: string | null) => {
    const d = String(mutabakatYmd ?? '').trim()
    return /^\d{4}-\d{2}-\d{2}$/.test(d) && d < istanbulTodayYmd() ? d : ''
  }

  const loadBayiLive = async (userName: string, codes: string[], depot: string, asOfDate = '') => {
    const invoiceItems = positionInvoices.flatMap((inv) => {
      const allocs = getInvoiceAllocations(inv, invoiceAllocations)
      const amount = allocationAmountForType(allocs, 'HAVALE') + allocationAmountForType(allocs, 'VADELI')
      const legalNumber = String(inv.legalNumber ?? '').trim()
      if (amount <= 0 || !legalNumber) return []
      return [{ key: inv.code, cari: bayiCodeOf(inv.customer), legalNumber }]
    })
    const collectionItems = positionCollections.flatMap((c) => {
      if (collectionKindOf(c.paymentFormCode, c.paymentFormDescription) !== 'VADETAH') return []
      const amount = Number(c.amount) || 0
      const day = String(c.issueDate ?? '').slice(0, 10)
      if (amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return []
      return [{ key: c.paymentKey ?? computePaymentKey(c.invoiceCode ?? '', c), cari: bayiCodeOf(c.customer), day, amount }]
    })
    const today = istanbulTodayYmd()
    // Gün sonu modunda Manim'in bugünkü "aktarıldı" durumu o günü yansıtmaz: tüm gelenler alınır,
    // o güne kadar Netsis'te karşılığı olmayanlar bekleyen sayılır. O günden sonra gelenler ayrıca toplanır.
    const manim = await fetchManimReceipts({
      userName,
      date: today,
      fromDate: ymdShift(asOfDate || today, -(MANIM_PENDING_LOOKBACK_DAYS - 1)),
      allBanks: true,
      untilNow: true,
      limit: asOfDate ? 20000 : 5000,
      onlyUntransferredIncoming: !asOfDate,
      onlyIncoming: !!asOfDate,
    }).catch((e) => ({ ok: false, receipts: [] as ManimReceiptRow[], message: e instanceof Error ? e.message : 'Manim hareketleri alınamadı' }))

    const manimAfterByCode: Record<string, number> = {}
    const manimItems = (manim.ok ? manim.receipts ?? [] : []).flatMap((r, idx) => {
      if (!isIncomingDirection(r.direction)) return []
      const st = String(r.receiptStatusCode ?? '').trim().toUpperCase()
      const transferred = st === 'AKTARILDI' || st.includes('TRANSFER')
      if (!asOfDate && transferred) return []
      const cari = resolveReceiptCariCode(r, codes)
      const amount = Number(r.amount) || 0
      const day = manimIstanbulDayKey(r.receiptDate)
      if (!cari || amount <= 0 || !day) return []
      if (asOfDate && day > asOfDate) {
        manimAfterByCode[cari] = (manimAfterByCode[cari] ?? 0) + amount
        return []
      }
      return [{ key: `manim:${idx}`, cari, day, amount, maxLagDays: 5, transferred }]
    })

    const live = await fetchBayiLiveBalances({ userName, codes, depot, asOfDate: asOfDate || undefined, invoices: invoiceItems, collections: [...collectionItems, ...manimItems] })
    if (!live.ok) throw new Error(live.message || 'Netsis bakiyesi alınamadı')
    const netsis: Record<string, number> = {}
    for (const row of live.balances ?? []) {
      const key = normalizeMatchCode(row.code)
      if (key) netsis[key] = Number(row.balance) || 0
    }
    const posted = new Set(live.postedCollectionKeys ?? [])
    const late = new Set(live.lateCollectionKeys ?? [])
    const manimByCode: Record<string, number> = {}
    for (const m of manimItems) {
      if (posted.has(m.key)) continue
      // Şu an aktarılmış ve Netsis'e o günden sonra işlendiği görülmeyen havale o gün zaten işlenmiş sayılır.
      if (m.transferred && !late.has(m.key)) continue
      manimByCode[m.cari] = (manimByCode[m.cari] ?? 0) + m.amount
    }
    return {
      asOf: live.asOf ?? new Date().toISOString(),
      asOfDate,
      netsis,
      postedInvoiceKeys: new Set(live.postedInvoiceKeys ?? []),
      postedCollectionKeys: posted,
      manimByCode,
      manimAfterByCode,
      groups: live.groups ?? [],
      manimError: manim.ok ? '' : manim.message || 'Manim hareketleri alınamadı',
    }
  }

  const [bayiLiveRefreshTick, setBayiLiveRefreshTick] = useState(0)

  // Mutabakat açılır açılmaz bankalar önden sorulur; dekont, temsilci ve bayi adımları aynı sonucu bekletmeden kullanır.
  const mutabakatTarihi = page === 'mutabakat' ? (selectedDataset.date ?? '') : ''
  useEffect(() => {
    if (!currentUser || !mutabakatTarihi) return
    const bugun = istanbulTodayYmd()
    fetchManimReceipts({ userName: currentUser.userName, date: bugun, fromDate: ymdShift(bayiAsOfFor(mutabakatTarihi) || bugun, -(MANIM_PENDING_LOOKBACK_DAYS - 1)), allBanks: true, untilNow: true, limit: 1 }).catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.userName, mutabakatTarihi])

  useEffect(() => {
    if (!currentUser) return
    const shouldFetch = page === 'bayi-havale-match' || (page === 'mutabakat' && mutabakatStep === 2)
    if (!shouldFetch) return
    const codes = cariBalanceCodesKey ? cariBalanceCodesKey.split('|').filter(Boolean) : []
    if (codes.length === 0) {
      setCariTotalBalancesByMatchCode({})
      setManimUntransferredByMatchCode({})
      setCariBalancesError('')
      return
    }
    let cancelled = false
    setCariBalancesLoading(true)
    setCariBalancesError('')
    loadBayiLive(currentUser.userName, codes, String(selectedDataset.depot ?? ''), bayiAsOfFor(selectedDataset.date))
      .then((r) => {
        if (cancelled) return
        setCariTotalBalancesByMatchCode(r.netsis)
        setNetsisPostedInvoiceKeys(r.postedInvoiceKeys)
        setNetsisPostedCollectionKeys(r.postedCollectionKeys)
        setManimUntransferredByMatchCode(r.manimByCode)
        setManimAfterByMatchCode(r.manimAfterByCode)
        setManimPendingError(r.manimError)
        setBayiLiveAsOf(r.asOf)
        setBayiLiveAsOfDate(r.asOfDate)
        setBayiGroups(r.groups)
      })
      .catch((e) => {
        if (cancelled) return
        setCariBalancesError(e instanceof Error ? e.message : 'Netsis bakiyesi alınamadı')
        setCariTotalBalancesByMatchCode({})
      })
      .finally(() => {
        if (!cancelled) setCariBalancesLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser, cariBalanceCodesKey, page, mutabakatStep, selectedDataset.date, selectedPosition, bayiLiveRefreshTick])

  useEffect(() => {
    if (!currentUser) {
      setIsmsBalancesByMatchCode({})
      setIsmsBalancesLoading(false)
      setIsmsBalancesError('')
      return
    }
    if (!ismsBalanceAsOfDate) {
      setIsmsBalancesByMatchCode({})
      setIsmsBalancesLoading(false)
      setIsmsBalancesError('')
      return
    }
    const shouldFetch = page === 'bayi-havale-match' || (page === 'mutabakat' && mutabakatStep === 2)
    if (!shouldFetch) return

    const codes = cariBalanceCodesKey ? cariBalanceCodesKey.split('|').filter(Boolean) : []
    if (codes.length === 0) {
      setIsmsBalancesByMatchCode({})
      setIsmsBalancesLoading(false)
      setIsmsBalancesError('')
      return
    }

    setIsmsBalancesLoading(true)
    setIsmsBalancesError('')
    fetchIsmsBalances({ userName: currentUser.userName, asOfDate: ismsBalanceAsOfDate, codes })
      .then((resp) => {
        if (!resp.ok) throw new Error(resp.message || 'ISMS bakiyesi alınamadı')
        const next: Record<string, number> = {}
        for (const row of resp.balances ?? []) {
          const key = normalizeMatchCode(row.code)
          if (!key) continue
          next[key] = Number(row.balance) || 0
        }
        setIsmsBalancesByMatchCode(next)
      })
      .catch((e) => {
        const msg = e instanceof Error ? e.message : 'ISMS bakiyesi alınamadı'
        setIsmsBalancesError(msg)
        setIsmsBalancesByMatchCode({})
      })
      .finally(() => setIsmsBalancesLoading(false))
  }, [currentUser, ismsBalanceAsOfDate, cariBalanceCodesKey, page, mutabakatStep])


  type BayiLiveData = {
    netsis: Record<string, number> | Map<string, number>
    postedInvoiceKeys: Set<string>
    postedCollectionKeys: Set<string>
    manimByCode: Record<string, number>
    manimAfterByCode: Record<string, number>
    isms: Record<string, number> | Map<string, number>
    groups: NonNullable<BayiLiveBalancesResponse['groups']>
  }

  const computeBayiRows = (live: BayiLiveData) => {
    const get = (m: Record<string, number> | Map<string, number>, k: string) => Number(m instanceof Map ? m.get(k) : m[k]) || 0
    // Netsis'e henüz işlenmemiş faturaların havale + vadeli kısmı
    const pendingInvoice: Record<string, number> = {}
    const pendingInvoiceItems: Record<string, Array<{ day: string; amount: number }>> = {}
    for (const inv of positionInvoices) {
      if (inv.legalNumber && live.postedInvoiceKeys.has(inv.code)) continue
      const allocs = getInvoiceAllocations(inv, invoiceAllocations)
      const amount = allocationAmountForType(allocs, 'HAVALE') + allocationAmountForType(allocs, 'VADELI')
      if (amount <= 0) continue
      const key = normalizeMatchCode(bayiCodeOf(inv.customer))
      if (!key) continue
      pendingInvoice[key] = (pendingInvoice[key] ?? 0) + amount
      const due = String(inv.dueDate ?? inv.issueDate ?? '').slice(0, 10) || istanbulTodayYmd()
      ;(pendingInvoiceItems[key] ??= []).push({ day: due, amount })
    }
    // Netsis'e henüz işlenmemiş vadeli nakit tahsilatlar
    const pendingCollection: Record<string, number> = {}
    for (const c of positionCollections) {
      if (collectionKindOf(c.paymentFormCode, c.paymentFormDescription) !== 'VADETAH') continue
      const amount = Number(c.amount) || 0
      if (amount <= 0) continue
      if (live.postedCollectionKeys.has(c.paymentKey ?? computePaymentKey(c.invoiceCode ?? '', c))) continue
      const key = normalizeMatchCode(bayiCodeOf(c.customer))
      if (key) pendingCollection[key] = (pendingCollection[key] ?? 0) + amount
    }

    // O gün söz verilen havale: havaleli fatura + vadeli tahsilat havalesi
    const promisedTransfer: Record<string, number> = {}
    for (const inv of positionInvoices) {
      const amount = allocationAmountForType(getInvoiceAllocations(inv, invoiceAllocations), 'HAVALE')
      const key = normalizeMatchCode(bayiCodeOf(inv.customer))
      if (amount > 0 && key) promisedTransfer[key] = (promisedTransfer[key] ?? 0) + amount
    }
    for (const c of positionCollections) {
      if (collectionKindOf(c.paymentFormCode, c.paymentFormDescription) !== 'VADETAHHAV') continue
      const key = normalizeMatchCode(bayiCodeOf(c.customer))
      const amount = Number(c.amount) || 0
      if (amount > 0 && key) promisedTransfer[key] = (promisedTransfer[key] ?? 0) + amount
    }

    const liveByCode: Record<string, ReturnType<typeof computeBayiLiveBalance>> = {}
    for (const r of havaleVadeliByBayiRows) {
      const matchCode = normalizeMatchCode(r.bayiKodu)
      liveByCode[matchCode] = computeBayiLiveBalance({
        netsisKesin: get(live.netsis, matchCode),
        bekleyenFatura: pendingInvoice[matchCode] ?? 0,
        bekleyenTahsilat: pendingCollection[matchCode] ?? 0,
        aktarilmamisHavale: live.manimByCode[matchCode] ?? 0,
        sonradanGelenHavale: cappedLateTransfer(live.manimAfterByCode[matchCode] ?? 0, promisedTransfer[matchCode] ?? 0),
      })
    }

    // Grup mahsubu (ISMS kuralı): aynı depoda aynı vergi numaralı carilerin tüm ödemeleri, tüm borç
    // kalemlerini en eski vadeden başlayarak kapatır (FIFO).
    const mahsupByCode: Record<string, { after: number; mahsup: number; kaynak: string[] }> = {}
    for (const g of live.groups ?? []) {
      const members: GroupMember[] = g.members.map((m) => {
        const code = normalizeMatchCode(m.code)
        const lv = liveByCode[code]
        const debtItems = [...m.debtItems, ...(pendingInvoiceItems[code] ?? [])]
        return { code, balance: lv ? lv.anlik : Number(m.balance) || 0, debtItems }
      })
      const res = allocateGroupFifoByDue(members)
      const creditors = members.filter((m) => m.balance < 0).map((m) => m.code)
      const debtors = members.filter((m) => m.balance > 0).map((m) => m.code)
      for (const r of Object.values(res)) {
        if (Math.abs(r.mahsup) < 0.01) continue
        mahsupByCode[r.code] = { after: r.after, mahsup: r.mahsup, kaynak: r.mahsup < 0 ? creditors : debtors }
      }
    }

    return havaleVadeliByBayiRows.map((r) => {
      const matchCode = normalizeMatchCode(r.bayiKodu)
      const lv = liveByCode[matchCode]
      const m = mahsupByCode[matchCode]
      const netsisValue = m ? m.after : lv.anlik
      const vadeliFatura = Number(invoiceVadeliTotalByMatchCode[matchCode] ?? 0) || 0
      const tahsilatVadeli = Number(tahsilatVadeliByMatchCode[matchCode] ?? 0) || 0
      const tahsilatVadeliHav = Number(tahsilatVadeliHavaleByMatchCode[matchCode] ?? 0) || 0
      const tahsilatVadeliBank = Number(tahsilatVadeliBankaByMatchCode[matchCode] ?? 0) || 0
      const ismsBakiye = get(live.isms, matchCode) + vadeliFatura - tahsilatVadeli - tahsilatVadeliHav - tahsilatVadeliBank
      return {
        bayiKodu: r.bayiKodu,
        bayi: r.bayi,
        netsisBakiyesi: netsisValue,
        netsisDokum: { ...lv, grupMahsubu: m?.mahsup ?? 0, grupKaynak: m?.kaynak ?? [] },
        ismsBakiyesi: ismsBakiye,
        fark: netsisValue - ismsBakiye,
      }
    })
  }

  const bayiHavaleEslemeRows = useMemo(
    () =>
      computeBayiRows({
        netsis: cariTotalBalancesByMatchCode,
        postedInvoiceKeys: netsisPostedInvoiceKeys,
        postedCollectionKeys: netsisPostedCollectionKeys,
        manimByCode: manimUntransferredByMatchCode,
        manimAfterByCode: manimAfterByMatchCode,
        isms: ismsBalancesByMatchCode,
        groups: bayiGroups,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      havaleVadeliByBayiRows,
      cariTotalBalancesByMatchCode,
      netsisPostedInvoiceKeys,
      netsisPostedCollectionKeys,
      ismsBalancesByMatchCode,
      invoiceVadeliTotalByMatchCode,
      tahsilatVadeliByMatchCode,
      tahsilatVadeliHavaleByMatchCode,
      tahsilatVadeliBankaByMatchCode,
      manimUntransferredByMatchCode,
      manimAfterByMatchCode,
      bayiGroups,
      positionInvoices,
      positionCollections,
      invoiceAllocations,
    ],
  )

  const invoiceNakitGrossTotal = useMemo(() => positionInvoices.reduce((s, inv) => s + faturaDosyaNakdi(inv), 0), [positionInvoices])
  const hesaplananTorba = useMemo(
    () => torbaHesapla({ faturalar: positionInvoices, tahsilatlar: positionCollections, faturaDagilim: invoiceAllocations, tahsilatDagilim: paymentAllocations }),
    [positionInvoices, positionCollections, invoiceAllocations, paymentAllocations],
  )
  // Aynı müşterinin havalesi hem nakde çevrilmiş hem "gelmeyen havale" olarak girilmiş olabilir.
  const havalesiNakdeCevrilenler = useMemo(() => {
    const out = new Set<string>()
    for (const inv of positionInvoices) if (faturaNakdi(inv, invoiceAllocations) > faturaDosyaNakdi(inv) + 0.005) out.add((inv.customer.code ?? '').trim())
    for (const c of positionCollections) if (tahsilatNakdi(c, paymentAllocations) > tahsilatNakdi(c, {}) + 0.005) out.add((c.customer.code ?? '').trim())
    out.delete('')
    return out
  }, [positionInvoices, positionCollections, invoiceAllocations, paymentAllocations])
  const pozisyonMusterileri = useMemo<Cari[]>(() => {
    const m = new Map<string, string>()
    for (const x of [...positionInvoices, ...positionCollections]) {
      const kod = (x.customer.code ?? '').trim()
      if (kod) m.set(kod, (x.customer.registeredName ?? '').trim())
    }
    return Array.from(m, ([kod, ad]) => ({ kod, ad })).sort((a, b) => a.ad.localeCompare(b.ad, 'tr'))
  }, [positionInvoices, positionCollections])

  const summaryTotals = useMemo(() => {
    if (!selectedPosition) return null

    const invoiceNakit = invoiceNakitGrossTotal
    const invoiceHavale = totalsByTypeInvoices.HAVALE
    const collectionVadeliTahsilatHavale = totalsByTypePayments.VADETAHHAV

    const havaleTutari = invoiceHavale
    const nakitTutari = invoiceNakit
    const rutToplam = havaleTutari + nakitTutari

    const vadeliSatisTutari = totalsByTypeInvoices.VADELI
    const genelToplam = rutToplam + vadeliSatisTutari

    const torbaTutari = hesaplananTorba

    return {
      havaleTutari,
      nakitTutari,
      nakitToplam: nakitTutari,
      vadeliTahsilatHavale: collectionVadeliTahsilatHavale,
      toplam: rutToplam,
      iskontoToplam: discountTotalAll,
      toplamTahsilat: paymentTotal,
      vadeliSatisTutari,
      genelToplam,
      torbaTutari,
      toplamSatisTutari: invoiceTotal,
    }
  }, [
    selectedPosition,
    invoiceNakitGrossTotal,
    hesaplananTorba,
    totalsByTypeInvoices,
    totalsByTypePayments,
    discountTotalAll,
    paymentTotal,
    invoiceTotal,
  ])

  const detailInvoices = useMemo(() => {
    if (!selectedPosition) return []
    const q = detailSearch.trim().toLowerCase()
    const byType = typeFilter
      ? positionInvoices.filter((inv) => allocationAmountForType(getInvoiceAllocations(inv, invoiceAllocations), typeFilter) > 0)
      : positionInvoices
    if (!q) return byType
    return byType.filter((inv) => {
      const hay = [
        inv.customer.registeredName,
        inv.customer.taxNumber ?? '',
        inv.code,
        inv.legalNumber ?? '',
        inv.position.code,
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [selectedPosition, positionInvoices, typeFilter, invoiceAllocations, detailSearch])

  const detailPayments = useMemo(() => {
    if (!selectedPosition) return []
    const q = detailSearch.trim().toLowerCase()
    const rows: Array<{ key: string; c: Collection; allocs: Allocation[] }> = []
    for (const c of positionCollections) {
      const key = c.paymentKey ?? computePaymentKey(c.invoiceCode ?? '', c)
      const allocs = getPaymentAllocations(key, c, paymentAllocations)
      if (typeFilter && allocationAmountForType(allocs, typeFilter) <= 0) continue
      if (q) {
        const hay = [
          c.customer.registeredName,
          c.customer.taxNumber ?? '',
          c.invoiceCode ?? '',
          c.code ?? '',
          c.paymentFormDescription ?? '',
          c.paymentFormCode ?? '',
        ]
          .join(' ')
          .toLowerCase()
        if (!hay.includes(q)) continue
      }
      rows.push({ key, c, allocs })
    }
    return rows
  }, [selectedPosition, positionCollections, typeFilter, paymentAllocations, detailSearch])

  const mutabakatInvoicesForEdit = useMemo(() => {
    if (!selectedPosition) return []
    const q = mutabakatCorrectionsSearch.trim().toLowerCase()
    if (!q) return positionInvoices
    return positionInvoices.filter((inv) => {
      const hay = [inv.customer.registeredName, inv.customer.taxNumber ?? '', inv.code, inv.legalNumber ?? '', inv.position.code].join(' ').toLowerCase()
      return hay.includes(q)
    })
  }, [selectedPosition, positionInvoices, mutabakatCorrectionsSearch])

  const mutabakatPaymentsForEdit = useMemo(() => {
    if (!selectedPosition) return []
    const q = mutabakatCorrectionsSearch.trim().toLowerCase()
    const rows: Array<{ key: string; c: Collection; allocs: Allocation[] }> = []
    for (const c of positionCollections) {
      const key = c.paymentKey ?? computePaymentKey(c.invoiceCode ?? '', c)
      const allocs = getPaymentAllocations(key, c, paymentAllocations)
      if (q) {
        const hay = [c.customer.registeredName, c.customer.taxNumber ?? '', c.invoiceCode ?? '', c.code ?? '', c.paymentFormDescription ?? '', c.paymentFormCode ?? '']
          .join(' ')
          .toLowerCase()
        if (!hay.includes(q)) continue
      }
      rows.push({ key, c, allocs })
    }
    return rows
  }, [selectedPosition, positionCollections, paymentAllocations, mutabakatCorrectionsSearch])

  // Kayıtlı mutabakatın forma yüklendiği son kayıt (aynı kaydı tekrar yükleyip girişi ezmemek için).
  const mutabakatFormKeyRef = useRef<string | null>(null)
  const mutabakatFormKey =
    mutabakatRecord &&
    mutabakatRecord.sourceFileDate === selectedDataset.date &&
    mutabakatRecord.depotCode === selectedDataset.depot &&
    mutabakatRecord.positionCode === selectedPosition
      ? `${mutabakatRecord.sourceFileDate}|${mutabakatRecord.depotCode}|${mutabakatRecord.positionCode}|${mutabakatRecord.updatedAt ?? ''}`
      : null

  const dekontlariDegistir = useCallback((f: (o: Dekont[]) => Dekont[]) => {
    setDekontlar(f)
    setFieldErrors((o) => ({ ...o, dekont: undefined }))
  }, [])

  const formuBosalt = () => {
    mutabakatFormKeyRef.current = null
    setRaporAcik(false)
    setMutabakatMode('NAKIT')
    setBanknoteCounts({ 200: 0, 100: 0, 50: 0, 20: 0, 10: 0, 5: 0, 1: 0 })
    setSelectedCashReceipts([])
    setDekontlar([])
    setFieldErrors({})
    setMutabakatAdjustments([])
  }

  // Pozisyon, gün ya da depo değişince elle girilen hiçbir şey yeni hesaba taşınmaz; kayıtlı mutabakat varsa sonra yüklenir.
  useEffect(() => {
    formuBosalt()
  }, [pozisyonAnahtari])

  const openMutabakat = () => {
    setPage('mutabakat')
    setMutabakatStep(0)
    setMutabakatCorrectionsTab('faturalar')
    setMutabakatCorrectionsSearch('')
    loadMutabakatForm()
  }

  const loadMutabakatForm = () => {
    if (
      mutabakatRecord &&
      mutabakatRecord.sourceFileDate === selectedDataset.date &&
      mutabakatRecord.depotCode === selectedDataset.depot &&
      mutabakatRecord.positionCode === selectedPosition
    ) {
      mutabakatFormKeyRef.current = mutabakatFormKey
      const hasCash = mutabakatRecord.cashJson != null
      const hasBank =
        (Number(mutabakatRecord.bankDepositAmount) || 0) > 0 ||
        (mutabakatRecord.dekontlar?.length ?? 0) > 0

      setMutabakatMode(hasCash && hasBank ? 'KARMA' : hasBank ? 'BANKA' : 'NAKIT')

      const cash = (mutabakatRecord.cashJson ?? {}) as {
        banknoteCounts?: Record<string, unknown>
        counterSelection?: { receiptId?: string; deviceIp?: string; autoNo?: string; transactionDateTime?: string }
        counterSelections?: Array<{ receiptId?: string; deviceIp?: string; autoNo?: string; transactionDateTime?: string }>
      }
      const bn = cash.banknoteCounts ?? {}
      const selectionsRaw = Array.isArray(cash.counterSelections) ? cash.counterSelections : []
      const single = cash.counterSelection ?? {}
      const selectionObjects = selectionsRaw
        .filter((x) => !!String(x?.receiptId ?? '').trim())
        .concat(String(single.receiptId ?? '').trim() ? [single] : [])
      const dedupedSelections = Array.from(new Map(selectionObjects.map((x) => [String(x?.receiptId ?? '').trim(), x] as const)).values())
      if (hasCash) {
        setBanknoteCounts({
          200: Number(bn['200'] ?? 0),
          100: Number(bn['100'] ?? 0),
          50: Number(bn['50'] ?? 0),
          20: Number(bn['20'] ?? 0),
          10: Number(bn['10'] ?? 0),
          5: Number(bn['5'] ?? 0),
          1: Number(bn['1'] ?? 0),
        })
        setSelectedCashReceipts(
          dedupedSelections.map((sel) => {
            const receiptId = String(sel?.receiptId ?? '').trim()
            return {
              counterId: receiptId,
              receiptId,
              deviceIp: String(sel?.deviceIp ?? '').trim(),
              transactionDateTime: String(sel?.transactionDateTime ?? '').trim(),
              displayTime: '',
              autoNo: String(sel?.autoNo ?? '').trim(),
              sequenceNo: 0,
              totalAmount: 0,
              totalQty: 0,
              banknoteCounts: {},
            }
          }),
        )
      } else {
        setBanknoteCounts({ 200: 0, 100: 0, 50: 0, 20: 0, 10: 0, 5: 0, 1: 0 })
        setSelectedCashReceipts([])
      }
      setDekontlar(mutabakatRecord.dekontlar ?? [])
      setFieldErrors({})
      setMutabakatAdjustments(mutabakatRecord.adjustments ?? [])
      return
    }

    formuBosalt()
  }

  useEffect(() => {
    if (page !== 'mutabakat' || !mutabakatFormKey) return
    if (mutabakatFormKeyRef.current === mutabakatFormKey) return
    loadMutabakatForm()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, mutabakatFormKey])

  const torbaTutari = summaryTotals?.torbaTutari ?? 0
  const cashTotal = BANKNOTES.reduce((s, d) => {
    const entered = banknoteCounts[d] ?? 0
    return s + (d === 1 ? entered : d * entered)
  }, 0)
  const torbaExtraTotal = mutabakatAdjustments
    .filter((a) => a.type === 'GELMEYEN_HAVALE_NAKIT')
    .reduce((s, a) => s + Math.abs(Number(a.amount) || 0), 0)
  const torbaTutariWithExtras = torbaTutari + torbaExtraTotal
  const adjustmentTotal = mutabakatAdjustments
    .filter((a) => a.type !== 'GELMEYEN_HAVALE_NAKIT')
    .reduce((s, a) => s + (Number(a.amount) || 0), 0)
  const cashEnabled = mutabakatMode === 'NAKIT' || mutabakatMode === 'KARMA'
  const bankEnabled = mutabakatMode === 'BANKA' || mutabakatMode === 'KARMA'
  const enteredTotal = (cashEnabled ? cashTotal : 0) + (bankEnabled ? dekontToplami(dekontlar) : 0)
  const mutabakatFark = enteredTotal + adjustmentTotal - torbaTutariWithExtras
  const isWithinMutabakatDiffLimit = Math.abs(mutabakatFark) <= mutabakatDiffLimitTl + 1e-9
  const mutabakatFarkClass = Math.abs(mutabakatFark) < 0.01 ? 'is-zero' : mutabakatFark > 0 ? 'is-positive' : 'is-negative'

  const dekontlarTamam = () => {
    const eksik = bankEnabled ? dekontEksigi(dekontlar) : ''
    if (!eksik) return true
    setFieldErrors({ dekont: eksik })
    setStatus({ type: 'error', message: eksik })
    window.setTimeout(() => document.getElementById('yatanHata')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0)
    return false
  }

  const validatePaymentInputs = () => {
    if (!dekontlarTamam()) return false
    if (enteredTotal <= 0) {
      setStatus({ type: 'error', message: 'Girilen toplam 0 olamaz' })
      return false
    }
    return true
  }

  const mutabakatSaved =
    mutabakatRecord &&
    mutabakatRecord.sourceFileDate === selectedDataset.date &&
    mutabakatRecord.depotCode === selectedDataset.depot &&
    mutabakatRecord.positionCode === selectedPosition
      ? mutabakatRecord
      : null

  /** Kapanan hesap herkese, onaydaki hesap temsilciye kilitlidir. */
  const girisKilitli = mutabakatSaved?.status === 'COMPLETED' || (temsilciGirisi && !!mutabakatSaved?.onay)

  const mutabakatLastSavedText = mutabakatSaved?.updatedAt ? formatDateTimeTr(mutabakatSaved.updatedAt) : ''

  const loadMutabakatArchive = useCallback(async () => {
    if (!currentUser?.userName) return
    if (!selectedDataset.date || !selectedDataset.depot || !selectedPosition) return
    setMutabakatArchiveLoading(true)
    setMutabakatArchiveError('')
    try {
      const r = await fetchMutabakatArchive({
        userName: currentUser.userName,
        date: selectedDataset.date,
        depot: selectedDataset.depot,
        position: selectedPosition,
      })
      if (!r.ok) {
        setMutabakatArchiveError(r.message || 'Arşiv okunamadı')
        setMutabakatArchiveRows([])
        return
      }
      setMutabakatArchiveRows(Array.isArray(r.rows) ? r.rows : [])
    } catch (e) {
      setMutabakatArchiveError(e instanceof Error ? e.message : 'Arşiv okunamadı')
      setMutabakatArchiveRows([])
    } finally {
      setMutabakatArchiveLoading(false)
    }
  }, [currentUser?.userName, selectedDataset.date, selectedDataset.depot, selectedPosition])

  useEffect(() => {
    if (temsilciGirisi) return
    void loadMutabakatArchive()
  }, [loadMutabakatArchive, mutabakatSaved?.updatedAt, mutabakatSaved?.completedAt, temsilciGirisi])

  const downloadTextFile = useCallback((args: { fileName: string; text: string }) => {
    const blob = new Blob([args.text], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = args.fileName
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }, [])

  const openMutabakatArchiveItem = useCallback(
    async (row: MutabakatArchiveRow) => {
      if (!currentUser?.userName) return
      setMutabakatArchiveModalOpen(true)
      setMutabakatArchiveModalTitle(`Arşiv - ${row.action === 'COMPLETE' ? 'Tamamla' : 'Kaydet'} • ${formatDateTimeTr(row.createdAt)}`)
      setMutabakatArchiveModalText('Yükleniyor...')
      const r = await fetchMutabakatArchiveItem({ userName: currentUser.userName, archiveId: row.archiveId })
      if (!r.ok) {
        setMutabakatArchiveModalText(r.message || 'Arşiv okunamadı')
        return
      }
      const jsonText =
        r.snapshotJson ??
        (() => {
          try {
            return JSON.stringify(r.snapshot ?? null, null, 2)
          } catch {
            return String(r.snapshot ?? '')
          }
        })()
      setMutabakatArchiveModalText(jsonText)
    },
    [currentUser?.userName],
  )

  const addMutabakatAdjustment = () => {
    const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`
    const rep = (representativeByPositionCode.get((selectedPosition ?? '').trim()) || selectedRepresentativeName).trim()
    const description = rep ? `${rep} hesap açığı` : 'Hesap açığı'
    setMutabakatAdjustments((prev) => prev.concat([{ id, type: 'ACIK', description, amount: 0, ...cariAlani(temsilciCarisi(selectedPosition)) }]))
  }

  const saveMutabakatData = async (): Promise<boolean> => {
    if (!currentUser) return false
    if (!selectedDataset.date || !selectedDataset.depot || !selectedPosition) return false
    if (!summaryTotals) return false
    setFieldErrors({})
    if (mutabakatSaved?.status === 'COMPLETED') {
      setStatus({ type: 'error', message: 'Bu pozisyon için mutabakat tamamlanmış. Değişiklik yapılamaz.' })
      return false
    }
    if (!dekontlarTamam()) return false
    if (enteredTotal <= 0) {
      setFieldErrors({ enteredTotal: 'Girilen toplam 0 olamaz' })
      setStatus({ type: 'error', message: 'Girilen toplam 0 olamaz' })
      return false
    }

    setStatus({ type: 'info', message: 'Mutabakat kaydediliyor...' })
    const cleanAdjustments = mutabakatAdjustments.map((a) => ({
      id: String(a.id),
      type: a.type,
      description: (a.description ?? '').trim(),
      amount: Number(a.amount) || 0,
      cariKod: a.cariKod,
      cariAd: a.cariAd,
    }))
    const cashCounterSelections =
      cashEnabled && selectedCashReceipts.length > 0
        ? selectedCashReceipts.map((r) => ({
            receiptId: r.receiptId,
            deviceIp: r.deviceIp || selectedDepotCashDevice?.deviceIp || '',
            autoNo: r.autoNo || undefined,
            transactionDateTime: r.transactionDateTime || undefined,
            totalAmount: Number(r.totalAmount) || 0,
            totalQty: Number(r.totalQty) || 0,
          }))
        : undefined
    const r = await saveMutabakat({
      userName: currentUser.userName,
      record: {
        sourceFileDate: selectedDataset.date,
        depotCode: selectedDataset.depot,
        positionCode: selectedPosition,
        mode: mutabakatMode,
        torbaTutari: torbaTutariWithExtras,
        enteredAmount: enteredTotal,
        cashJson: cashEnabled
          ? {
              banknoteCounts,
              ...(cashCounterSelections && cashCounterSelections.length > 0 ? { counterSelections: cashCounterSelections } : {}),
            }
          : undefined,
        dekontlar: bankEnabled ? dekontlar : [],
        adjustments: cleanAdjustments,
      },
    })
    if (!r.ok || !r.record) {
      setStatus({ type: 'error', message: r.message || 'Mutabakat kaydedilemedi' })
      return false
    }
    kayitUygula(r.record)
    const savedRecord = r.record
    setPositions((prev) =>
      prev.map((p) =>
        p.code === savedRecord.positionCode
          ? { ...p, mutabakatStatus: savedRecord.status === 'COMPLETED' ? 'COMPLETED' : 'DRAFT', mutabakatDiff: Number(savedRecord.diffAmount) || 0, onayBekliyor: false }
          : p,
      ),
    )
    setStatus({
      type: 'success',
      message:
        Math.abs(Number(r.record.diffAmount) || 0) <= mutabakatDiffLimitTl + 1e-9
          ? `Mutabakat kaydedildi (Fark limit içinde: ${formatMoney(mutabakatDiffLimitTl)})`
          : 'Mutabakat kaydedildi',
    })
    return true
  }

  saveMutabakatDataRef.current = saveMutabakatData

  const goToNextPosition = () => {
    if (!nextPositionCode) return
    setSelectedPosition(nextPositionCode)
    setTypeFilter(null)
    setDetailSearch('')
    setPositionTab('faturalar')
    setMutabakatStep(0)
    setPage('main')
    setStatus(null)
  }

  const completeMutabakatData = async () => {
    if (!currentUser) return
    if (!mutabakatSaved) return
    if (mutabakatSaved.status === 'COMPLETED') return
    if (!isWithinMutabakatDiffLimit) {
      setStatus({ type: 'error', message: `Fark limit dışında. İzinli limit: ${formatMoney(mutabakatDiffLimitTl)}` })
      return
    }

    if (duzeltmeImzasi(mutabakatAdjustments) !== duzeltmeImzasi(mutabakatSaved.adjustments)) {
      setStatus({ type: 'error', message: 'Düzeltmeler değişti. Önce Kaydet düğmesine basın.' })
      return
    }

    // Kaydedilen torba, faturaların bugünkü durumundan hesaplanan torbayla aynı olmalı.
    if (Math.abs(torbaTutariWithExtras - mutabakatSaved.torbaTutari) > 0.01) {
      setStatus({ type: 'error', message: `Kaydedilen torba (${formatMoney(mutabakatSaved.torbaTutari)}) ile hesaplanan torba (${formatMoney(torbaTutariWithExtras)}) farklı. Girişleri inceleyip yeniden kaydedin.` })
      return
    }

    setStatus({ type: 'info', message: 'Mutabakat tamamlanıyor...' })
    const r = await completeMutabakat({
      userName: currentUser.userName,
      sourceFileDate: mutabakatSaved.sourceFileDate,
      depotCode: mutabakatSaved.depotCode,
      positionCode: mutabakatSaved.positionCode,
    })
    if (!r.ok || !r.record) {
      setStatus({ type: 'error', message: r.message || 'Mutabakat tamamlanamadı' })
      return
    }
    kayitUygula(r.record)
    setPositions((prev) =>
      prev.map((p) => (p.code === r.record!.positionCode ? { ...p, mutabakatStatus: 'COMPLETED', onayBekliyor: false } : p)),
    )
    setStatus({ type: 'success', message: 'Mutabakat tamamlandı' })
  }

  const onayIste = async (yol: 'onaya-gonder' | 'geri-cek' | 'geri-gonder', mesaj: string, neden?: string) => {
    if (!selectedDataset.date || !selectedDataset.depot || !selectedPosition) return
    const hesap = { sourceFileDate: selectedDataset.date, depotCode: selectedDataset.depot, positionCode: selectedPosition }
    const r = await mutabakatOnayi(yol, { ...hesap, neden }).catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : '' }))
    const son = await fetchMutabakat({ date: hesap.sourceFileDate, depot: hesap.depotCode, position: hesap.positionCode }).catch(() => null)
    if (son?.ok && son.record) kayitUygula(son.record)
    if (!r.ok) return setStatus({ type: 'error', message: r.message || 'İşlem yapılamadı' })
    setPositions((prev) => prev.map((p) => (p.code === hesap.positionCode ? { ...p, onayBekliyor: yol === 'onaya-gonder' } : p)))
    setStatus({ type: 'success', message: mesaj })
  }
  const kaydetVeGonder = async () => {
    if (await saveMutabakatData()) await onayIste('onaya-gonder', 'Hesabınız onaya gönderildi')
  }

  const reopenMutabakatData = async () => {
    if (!mutabakatSaved || mutabakatSaved.status !== 'COMPLETED') return
    const gerekce = window.prompt('Hesabı neden yeniden açıyorsunuz?')?.trim()
    if (!gerekce) return
    const r = await reopenMutabakat({ sourceFileDate: mutabakatSaved.sourceFileDate, depotCode: mutabakatSaved.depotCode, positionCode: mutabakatSaved.positionCode, gerekce })
    if (!r.ok) {
      setStatus({ type: 'error', message: r.message || 'Hesap yeniden açılamadı' })
      return
    }
    setMutabakatRecord({ ...mutabakatSaved, status: 'DRAFT', completedAt: undefined, completedBy: undefined })
    setPositions((prev) => prev.map((p) => (p.code === mutabakatSaved.positionCode ? { ...p, mutabakatStatus: 'DRAFT' } : p)))
    setStatus({ type: 'success', message: 'Hesap yeniden açıldı. Kapatmadan önce yeniden kaydedin.' })
  }

  const raporBayileriGetir = async (rec: MutabakatRecord): Promise<BayiFarklari> => {
    if (!currentUser) return { durum: 'hata', mesaj: '' }
    const codes = Array.from(new Set(havaleVadeliByBayiRows.map((r) => String(r.bayiKodu ?? '').trim()).filter(Boolean))).slice(0, 800)
    if (codes.length === 0) return { durum: 'tamam', satirlar: [], not: 'Bu pozisyonda havale ya da vadeli satışı olan bayi yok.', uyari: '' }
    try {
      // ISMS bakiyesi bir önceki iş gününe bakar (pazartesi için cumartesi).
      const gun = new Date(`${rec.sourceFileDate}T00:00:00Z`).getUTCDay()
      const [live, isms] = await Promise.all([
        loadBayiLive(currentUser.userName, codes, String(rec.depotCode ?? ''), bayiAsOfFor(rec.sourceFileDate)),
        fetchIsmsBalances({ userName: currentUser.userName, asOfDate: ymdAddDays(rec.sourceFileDate, gun === 1 ? -2 : -1), codes }),
      ])
      if (!isms.ok) return { durum: 'hata', mesaj: isms.message || 'ISMS bakiyesi alınamadı' }
      const ismsKodlari = new Map((isms.balances ?? []).flatMap((b) => (normalizeMatchCode(b.code) ? [[normalizeMatchCode(b.code), Number(b.balance) || 0] as const] : [])))
      const satirlar = computeBayiRows({ ...live, isms: ismsKodlari })
        .filter((r) => (Number(r.fark) || 0) > 0.01)
        .map((r) => ({ kod: r.bayiKodu, ad: r.bayi, netsis: r.netsisBakiyesi, isms: r.ismsBakiyesi, fark: r.fark }))
      return {
        durum: 'tamam',
        satirlar,
        not: `Netsis bakiyesi ${live.asOfDate ? `${formatDateTr(live.asOfDate)} gün sonu itibarıyladır` : `anlıktır (${formatDateTimeTr(live.asOf)})`}. Netsis'e henüz işlenmemiş faturalar, tahsilatlar, aktarılmamış havaleler ve aynı vergi numaralı carilerin grup mahsubu dahildir.`,
        uyari: live.manimError ? 'Banka hareketleri alınamadı. Aktarılmamış havaleler düşülmediği için farklar olduğundan yüksek görünebilir.' : '',
      }
    } catch (e) {
      return { durum: 'hata', mesaj: e instanceof Error ? e.message : '' }
    }
  }

  const raporuAc = (rec: MutabakatRecord) => {
    setRaporBayileri({ anahtar: '', veri: { durum: 'yukleniyor' } })
    setRaporAcik(true)
    const anahtar = `${rec.sourceFileDate}|${rec.depotCode}|${rec.positionCode}`
    if (!temsilciGirisi) void raporBayileriGetir(rec).then((veri) => setRaporBayileri({ anahtar, veri }))
  }
  const raporuKapat = useCallback(() => setRaporAcik(false), [])

  /** Raporun satış bölümü, gün sonu raporuyla aynı hesaptan geçer. */
  const pozisyonOzeti = useMemo(() => {
    if (!raporAcik) return null
    const urunler = new Map<string, { kod: string; ad: string; sira: number; miktar: number; tutar: number }>()
    let miktar = 0
    for (const i of invoices) {
      if ((i.status ?? '').trim().toUpperCase() === 'X') continue
      for (const d of i.details ?? []) {
        const q = Number(d.quantity) || 0
        if (!q) continue
        const kod = (d.product.code ?? '').trim()
        const u = urunler.get(kod) ?? { kod, ad: (d.product.description ?? '').trim(), sira: Number(d.product.sequence) || 0, miktar: 0, tutar: 0 }
        u.miktar += q
        u.tutar += Number(d.netAmount) || 0
        miktar += q
        urunler.set(kod, u)
      }
    }
    const odeme = (p: Payment) => ({ kod: p.paymentFormCode ?? '', ad: p.paymentFormDescription ?? '', tutar: Number(p.amount) || 0 })
    const degisen = (l?: Allocation[]) => (l && l.length > 0 ? l : undefined)
    return gunSonuOzeti({
      pozisyonlar: [{ kod: 'P', ad: '', temsilci: '', miktar, hesap: null }],
      urunler: Array.from(urunler.values()),
      faturalar: invoices.map((i) => ({ kod: i.code, pozisyon: 'P', musteri: bayiCodeOf(i.customer), iptal: (i.status ?? '').trim().toUpperCase() === 'X', tur: i.salesType, net: Number(i.netAmount) || 0, iskonto: Number(i.totalDiscount) || 0, odemeler: (i.payments ?? []).map(odeme), dagilim: degisen(invoiceAllocations[i.code]) })),
      tahsilatlar: collections.map((c) => {
        const anahtar = c.paymentKey ?? computePaymentKey(c.invoiceCode ?? '', c)
        return { anahtar, pozisyon: 'P', musteri: bayiCodeOf(c.customer), ...odeme(c), dagilim: degisen(paymentAllocations[anahtar]) }
      }),
    })
  }, [raporAcik, invoices, collections, invoiceAllocations, paymentAllocations])
  const raporDegisiklikleri: TipDegisikligi[] = !raporAcik ? [] : [
    ...positionInvoices.filter((i) => (invoiceAllocations[i.code]?.length ?? 0) > 0).map((i) => ({ tur: 'Fatura' as const, belge: i.code, bayiKodu: bayiCodeOf(i.customer), bayi: (i.customer.registeredName ?? '').trim() || '-', onceki: allocationSummary(deriveInvoiceAllocations(i)), yeni: allocationSummary(getInvoiceAllocations(i, invoiceAllocations)) })),
    ...positionCollections.flatMap((c) => {
      const anahtar = c.paymentKey ?? computePaymentKey(c.invoiceCode ?? '', c)
      if (!paymentAllocations[anahtar]?.length) return []
      return [{ tur: 'Tahsilat' as const, belge: c.invoiceCode ?? '-', bayiKodu: bayiCodeOf(c.customer), bayi: (c.customer.registeredName ?? '').trim() || '-', onceki: allocationSummary(derivePaymentAllocations(c)), yeni: allocationSummary(getPaymentAllocations(anahtar, c, paymentAllocations)) }]
    }),
  ]

  const updateInvoiceAllocations = (invoiceCode: string, next: Allocation[]) => {
    if (!currentUser) return
    setStatus({ type: 'info', message: 'Kaydediliyor...' })
    saveInvoiceAllocationsSql({ userName: currentUser.userName, invoiceCode, allocations: next })
      .then((r) => {
        if (!r.ok) throw new Error(r.message || 'Kaydetme başarısız')
        setInvoiceAllocations((prev) => ({ ...prev, [invoiceCode]: next }))
        setStatus(null)
      })
      .catch((e) => {
        setStatus({ type: 'error', message: e instanceof Error ? e.message : 'Kaydetme sırasında hata' })
      })
  }

  const updatePaymentAllocations = (paymentKey: string, next: Allocation[]) => {
    if (!currentUser) return
    setStatus({ type: 'info', message: 'Kaydediliyor...' })
    savePaymentAllocationsSql({ userName: currentUser.userName, paymentKey, allocations: next })
      .then((r) => {
        if (!r.ok) throw new Error(r.message || 'Kaydetme başarısız')
        setPaymentAllocations((prev) => ({ ...prev, [paymentKey]: next }))
        setStatus(null)
      })
      .catch((e) => {
        setStatus({ type: 'error', message: e instanceof Error ? e.message : 'Kaydetme sırasında hata' })
      })
  }

  if (!currentUser) return <LoginPage onLogin={onLogin} />

  const pageTitle =
    page === 'mutabakat'
      ? 'Mutabakat'
      : page === 'bayi-havale-match'
        ? 'Bayi Havale Eşleme'
      : page === 'end-of-day-report'
        ? 'Gün Sonu Raporu'
      : page === 'nakit'
        ? 'Nakit Takibi'
      : page === 'fatura-kontrol'
        ? 'Fatura Kontrol'
      : page === 'iptal'
        ? 'İptal E-Faturalar'
      : page === 'netsis'
        ? 'Netsis Aktarımı'
      : page === 'position-representative'
        ? 'Pozisyon - Temsilci'
        : page === 'user-admin'
          ? 'Yönetim'
        : selectedPosition
          ? `Pozisyon: ${selectedPosition}`
          : 'Pozisyon Hesabı'

  const pageMeta = [selectedDataset.date ? formatDateTr(selectedDataset.date) : '', selectedDataset.depot ? depotLabel(selectedDataset.depot) : ''].filter(Boolean).join(' • ')

  return (
    <>
    {raporAcik && mutabakatSaved && pozisyonOzeti ? (
      <MutabakatRaporu
        kayit={mutabakatSaved}
        temsilci={selectedRepresentativeName}
        ozet={pozisyonOzeti}
        degisiklikler={raporDegisiklikleri}
        bayiler={temsilciGirisi ? null : raporBayileri.anahtar === '' || raporBayileri.anahtar === pozisyonAnahtari ? raporBayileri.veri : { durum: 'yukleniyor' }}
        onYenidenDene={() => raporuAc(mutabakatSaved)}
        onKapat={raporuKapat}
      />
    ) : null}
    <div className="app-shell">
      <div className="layout">
        <aside className="sidebar">
          <div className="sidebar-header">
            <div className="sidebar-brand">
              <span className="brand-mark" aria-hidden="true">HK</span>
              Hesap Kapatma
            </div>
            <div className="sidebar-user">
              {currentUser.userName}
              {` (${roleLabel(currentUser.roleCode)})`}
            </div>
          </div>

          <nav className="sidebar-nav">
            {canMainPage ? (
              <button
                className={`nav-item ${page === 'main' ? 'active' : ''}`}
                type="button"
                onClick={() => {
                  setPage('main')
                }}
              >
                <span className="nav-icon"><IconPositions /></span>
                <span>Pozisyon Hesabı</span>
              </button>
            ) : null}
            {canMutabakatPage ? (
              <button
                className={`nav-item ${page === 'mutabakat' ? 'active' : ''}`}
                type="button"
                onClick={() => {
                  setPage('mutabakat')
                  setMutabakatStep(0)
                }}
              >
                <span className="nav-icon"><IconReconcile /></span>
                <span>Mutabakat</span>
              </button>
            ) : null}
            {canReportPage ? (
              <button
                className={`nav-item ${page === 'end-of-day-report' ? 'active' : ''}`}
                type="button"
                onClick={() => {
                  setPage('end-of-day-report')
                }}
              >
                <span className="nav-icon"><IconReport /></span>
                <span>Gün Sonu Raporu</span>
              </button>
            ) : null}
            {canReportPage ? (
              <button
                className={`nav-item ${page === 'fatura-kontrol' ? 'active' : ''}`}
                type="button"
                onClick={() => {
                  setSelectedPosition(null)
                  setPage('fatura-kontrol')
                }}
              >
                <span className="nav-icon"><IconFaturaKontrol /></span>
                <span>Fatura Kontrol</span>
              </button>
            ) : null}
            {canReportPage ? (
              <button
                className={`nav-item ${page === 'iptal' ? 'active' : ''}`}
                type="button"
                onClick={() => {
                  setSelectedPosition(null)
                  setPage('iptal')
                }}
              >
                <span className="nav-icon"><IconIptal /></span>
                <span>İptal E-Faturalar</span>
              </button>
            ) : null}
            {canNakitPage ? (
              <button
                className={`nav-item ${page === 'nakit' ? 'active' : ''}`}
                type="button"
                onClick={() => {
                  setSelectedPosition(null)
                  setPage('nakit')
                }}
              >
                <span className="nav-icon"><IconNakit /></span>
                <span>Nakit Takibi</span>
              </button>
            ) : null}
            {canBayiHavaleMatchPage ? (
              <button
                className={`nav-item ${page === 'bayi-havale-match' ? 'active' : ''}`}
                type="button"
                onClick={() => {
                  setPage('bayi-havale-match')
                  setTypeFilter(null)
                  setPositionTab('faturalar')
                  setDetailSearch('')
                }}
              >
                <span className="nav-icon"><IconTransfer /></span>
                <span>Bayi Havale Eşleme</span>
              </button>
            ) : null}
            {canNetsisPage ? (
              <button
                className={`nav-item ${page === 'netsis' ? 'active' : ''}`}
                type="button"
                onClick={() => {
                  setSelectedPosition(null)
                  setPage('netsis')
                }}
              >
                <span className="nav-icon"><IconNetsis /></span>
                <span>Netsis Aktarımı</span>
              </button>
            ) : null}
            {canPositionRepresentativePage ? (
              <button
                className={`nav-item ${page === 'position-representative' ? 'active' : ''}`}
                type="button"
                onClick={() => {
                  setSelectedPosition(null)
                  setTypeFilter(null)
                  setPositionTab('faturalar')
                  setDetailSearch('')
                  setPage('position-representative')
                }}
              >
                <span className="nav-icon"><IconPerson /></span>
                <span>Pozisyon - Temsilci</span>
              </button>
            ) : null}
            {canUserAdminPage ? (
              <button
                className={`nav-item ${page === 'user-admin' ? 'active' : ''}`}
                type="button"
                onClick={() => {
                  setPage('user-admin')
                }}
              >
                <span className="nav-icon"><IconUsers /></span>
                <span>Yönetim</span>
              </button>
            ) : null}
          </nav>

          <div className="sidebar-footer">
            <button
              className="btn btn-secondary btn-help"
              type="button"
              onClick={() => {
                setHelpTab(page === 'mutabakat' ? 'mutabakat' : page === 'end-of-day-report' ? 'rapor' : page === 'user-admin' ? 'yonetim' : 'genel')
                setHelpOpen(true)
              }}
            >
              Kılavuz
            </button>
            {pageMeta ? <div className="sidebar-meta">{pageMeta}</div> : null}
            <button className="btn btn-secondary" type="button" onClick={onLogout}>
              Çıkış
            </button>
          </div>
        </aside>

        <main className="main">
          <div className="main-header">
            <div className="main-header-left">
              <div className="main-title">{pageTitle}</div>
              <div className="main-subtitle">
                {page === 'netsis'
                  ? 'Kapanan hesapların kontrolü ve Netsis\'e aktarımı'
                  : page === 'position-representative'
                  ? 'Pozisyona göre temsilci tanımlama'
                  : page === 'bayi-havale-match'
                    ? 'Bayi havale eşleme kontrol ekranı'
                  : page === 'end-of-day-report'
                    ? 'Günün satışı, tahsilatı ve kapanan hesaplar'
                  : page === 'nakit'
                    ? "Depodaki nakit, Loomis gönderimleri ve Netsis kasası"
                  : page === 'fatura-kontrol'
                    ? "Dosyadaki faturalar e-Logo'da ve Netsis'te var mı"
                  : page === 'iptal'
                    ? 'İptal edilen e-Faturalar ve durumları'
                  : page === 'mutabakat'
                    ? 'Mutabakat akışı'
                    : page === 'user-admin'
                      ? 'Kullanıcılar, ayarlar, yedekler ve veri silme'
                      : pageMeta || 'Tarih ve depo seçin'}
              </div>
            </div>
            <div className="main-header-right">
              <button
                className="btn btn-secondary btn-help"
                type="button"
                onClick={() => {
                  setHelpTab(page === 'mutabakat' ? 'mutabakat' : page === 'end-of-day-report' ? 'rapor' : page === 'user-admin' ? 'yonetim' : 'genel')
                  setHelpOpen(true)
                }}
              >
                Kılavuz
              </button>
              {selectedPosition ? (
                <button
                  className="btn btn-secondary"
                  type="button"
                  onClick={() => {
                    if (page === 'mutabakat') {
                      setPage('main')
                      setTypeFilter(null)
                      setDetailSearch('')
                      return
                    }
                    setSelectedPosition(null)
                    setTypeFilter(null)
                    setPositionTab('faturalar')
                  }}
                >
                  {page === 'mutabakat' ? 'Pozisyon Detayı' : 'Pozisyonlara Dön'}
                </button>
              ) : null}
            </div>
          </div>

          <div className="app-container">
            {page === 'end-of-day-report' ? (
        <GunSonuPage userName={currentUser.userName} tarih={selectedDataset.date ?? ''} depo={selectedDataset.depot ?? ''} dosyalar={importFiles} />
      ) : page === 'nakit' ? (
        <NakitPage tarih={selectedDataset.date ?? ''} depo={selectedDataset.depot ?? ''} dosyalar={importFiles} />
      ) : page === 'fatura-kontrol' ? (
        <FaturaKontrolPage tarih={selectedDataset.date ?? ''} depo={selectedDataset.depot ?? ''} dosyalar={importFiles} tarayabilir={onaylayabilir(currentUser.roleCode)} />
      ) : page === 'iptal' ? (
        <IptalPage tarih={selectedDataset.date ?? ''} dosyalar={importFiles} durumEkleyebilir={onaylayabilir(currentUser.roleCode)} />
      ) : page === 'netsis' ? (
        <NetsisPage
          yonetici={currentUser.roleCode === 'ADMIN'}
          tarih={selectedDataset.date ?? ''}
          depo={selectedDataset.depot ?? ''}
          tarihler={dateOptions}
          depolar={depotOptions}
          onTarih={setSelectedDate}
          onDepo={setSelectedDepot}
          onPozisyon={(kod) => {
            setSelectedPosition(kod)
            setMutabakatStep(0)
            setPage('mutabakat')
          }}
        />
      ) : page === 'position-representative' ? (
        <>
          <div className="header">
            <div className="toast-stack">
              {status ? (
                <div className={`toast ${status.type}`}>
                  <div className="toast-message">{status.message}</div>
                  <button className="toast-close" type="button" onClick={() => setStatus(null)}>
                    ×
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="upload-section">
            <div className="upload-box" style={{ gap: 10, alignItems: 'end' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 220 }}>
                <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-2)' }}>Pozisyon</label>
                <input list="positionCodes" value={repPositionCode} onChange={(e) => setRepPositionCode(e.target.value)} placeholder="Pozisyon kodu" />
                <datalist id="positionCodes">
                  {repPositions.map((p) => (
                    <option key={p.code} value={p.code} />
                  ))}
                </datalist>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 260 }}>
                <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-2)' }}>Temsilci</label>
                <input value={repName} onChange={(e) => setRepName(e.target.value)} placeholder="Temsilci adı" />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 180 }}>
                <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-2)' }}>Telefon</label>
                <input value={repPhone} onChange={(e) => setRepPhone(e.target.value)} placeholder="5xxxxxxxxx" />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 260 }}>
                <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-2)' }}>Netsis carisi (açık/fazla için)</label>
                <CariSecici deger={repCari} onSec={setRepCari} placeholder="Personel carisi ara" />
              </div>
              <button
                className="btn btn-primary"
                type="button"
                onClick={async () => {
                  const pc = repPositionCode.trim()
                  const rn = repName.trim()
                  const rp = repPhone.trim()
                  if (!pc || !rn || !rp) {
                    setStatus({ type: 'error', message: 'Pozisyon, temsilci ve telefon zorunlu' })
                    return
                  }
                  setStatus({ type: 'info', message: 'Kaydediliyor...' })
                  const r = await savePositionRepresentative({
                    userName: currentUser.userName,
                    positionCode: pc,
                    representativeName: rn,
                    phoneNumber: rp,
                    cariKod: repCari?.kod,
                    cariAd: repCari?.ad,
                  })
                  if (!r.ok || !r.mapping) {
                    setStatus({ type: 'error', message: r.message || 'Kaydedilemedi' })
                    return
                  }
                  setRepMappings((prev) => {
                    const next = prev.filter((x) => x.positionCode !== r.mapping!.positionCode)
                    next.push(r.mapping!)
                    next.sort((a, b) => a.positionCode.localeCompare(b.positionCode))
                    return next
                  })
                  setAllRepMappings((prev) => {
                    const next = prev.filter((x) => x.positionCode !== r.mapping!.positionCode)
                    next.push(r.mapping!)
                    next.sort((a, b) => a.positionCode.localeCompare(b.positionCode))
                    return next
                  })
                  setRepPositionCode('')
                  setRepName('')
                  setRepPhone('')
                  setRepCari(undefined)
                  setStatus({ type: 'success', message: 'Kaydedildi' })
                }}
              >
                Kaydet
              </button>
            </div>
          </div>

          <div className="table-section">
            <div className="table-header">
              <span className="table-title">Eşlemeler</span>
              <div className="actions"></div>
            </div>
            <div className="table-search">
              <input value={repSearch} onChange={(e) => setRepSearch(e.target.value)} placeholder="Ara (pozisyon / temsilci / telefon)" />
              <button className="btn btn-secondary" type="button" onClick={() => setRepSearch('')} disabled={!repSearch.trim()}>
                Temizle
              </button>
            </div>
            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Pozisyon</th>
                    <th>Temsilci</th>
                    <th>Telefon</th>
                    <th>Netsis carisi</th>
                    <th>Güncelleyen</th>
                    <th>Güncelleme Tarihi</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {repMappingsLoading ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', color: 'var(--muted)' }}>
                        Yükleniyor...
                      </td>
                    </tr>
                  ) : filteredRepMappings.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', color: 'var(--muted)' }}>
                        Kayıt yok
                      </td>
                    </tr>
                  ) : (
                    filteredRepMappings.map((m) => (
                      <tr key={m.positionCode}>
                        <td>{m.positionCode}</td>
                        <td>{m.representativeName}</td>
                        <td>{m.phoneNumber || '-'}</td>
                        <td>{m.cariKod ? `${m.cariKod} ${m.cariAd ?? ''}` : '-'}</td>
                        <td>{m.updatedBy ?? '-'}</td>
                        <td>{m.updatedAt ? formatDateTr(m.updatedAt.slice(0, 10)) : '-'}</td>
                        <td>
                          <button
                            className="btn btn-secondary"
                            type="button"
                            onClick={() => {
                              setRepPositionCode(m.positionCode)
                              setRepName(m.representativeName)
                              setRepPhone(m.phoneNumber ?? '')
                              setRepCari(m.cariKod ? { kod: m.cariKod, ad: m.cariAd ?? '' } : undefined)
                            }}
                          >
                            Düzenle
                          </button>
                          <button
                            className="btn btn-secondary"
                            type="button"
                            onClick={async () => {
                              setStatus({ type: 'info', message: 'Siliniyor...' })
                              const r = await deletePositionRepresentative({ userName: currentUser.userName, positionCode: m.positionCode })
                              if (!r.ok) {
                                setStatus({ type: 'error', message: r.message || 'Silinemedi' })
                                return
                              }
                              setRepMappings((prev) => prev.filter((x) => x.positionCode !== m.positionCode))
                              setAllRepMappings((prev) => prev.filter((x) => x.positionCode !== m.positionCode))
                              setStatus({ type: 'success', message: 'Silindi' })
                            }}
                          >
                            Sil
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : page === 'user-admin' ? (
        canUserAdminPage ? (
          <YonetimPage
            userName={currentUser.userName}
            bolum={yonetimBolumu}
            onBolum={setYonetimBolumu}
            tarih={selectedDataset.date ?? ''}
            depo={selectedDataset.depot ?? ''}
            dosyalar={importFiles}
            onDosyalar={(l) => {
              setImportFiles(l)
              setSelectedPosition(null)
              setVeriSurumu((n) => n + 1)
            }}
            farkLimiti={mutabakatDiffLimitTl}
            onFarkLimiti={setMutabakatDiffLimitTl}
          />
        ) : null
      ) : page === 'bayi-havale-match' ? (
        <>
          <div className="header">
            <h1>{selectedPosition ?? 'Pozisyon seçilmedi'}</h1>
            <p>{selectedPosition ? `${selectedDataset.date ? formatDateTr(selectedDataset.date) : '-'} • ${selectedDataset.depot ? depotLabel(selectedDataset.depot) : '-'}` : 'Tarih, depo ve pozisyon seçerek eşleme kontrolü yapın'}</p>
            <div className="toast-stack">
              {status ? (
                <div className={`toast ${status.type}`}>
                  <div className="toast-message">{status.message}</div>
                  <button className="toast-close" type="button" onClick={() => setStatus(null)}>
                    ×
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="filters">
            <div className="filter-group">
              <label>Tarih</label>
              <select
                value={selectedDate}
                onChange={(e) => {
                  setSelectedDate(e.target.value)
                  setSelectedPosition(null)
                }}
              >
                <option value="">Seçiniz</option>
                {dateOptions.map((d) => (
                  <option key={d} value={d}>
                    {formatDateTr(d)}
                  </option>
                ))}
              </select>
            </div>
            <div className="filter-group">
              <label>Depo</label>
              <select
                value={selectedDepot}
                disabled={!selectedDate.trim() || depotOptions.length === 0}
                onChange={(e) => {
                  setSelectedDepot(e.target.value)
                  setSelectedPosition(null)
                }}
              >
                <option value="">Seçiniz</option>
                {depotOptions.map((d) => (
                  <option key={d} value={d}>
                    {depotLabel(d)}
                  </option>
                ))}
              </select>
            </div>
            <div className="filter-group">
              <label>Pozisyon</label>
              <select value={selectedPosition ?? ''} disabled={!selectedDataset.date || !selectedDataset.depot || positions.length === 0} onChange={(e) => setSelectedPosition(e.target.value || null)}>
                <option value="">Seçiniz</option>
                {positions.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.code}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {!selectedDataset.date ? (
            <div className="upload-section">
              <div className="empty">Önce tarih seçin.</div>
            </div>
          ) : !selectedDataset.depot ? (
            <div className="upload-section">
              <div className="empty">Önce depo seçin.</div>
            </div>
          ) : positionsLoading ? (
            <div className="upload-section">
              <div className="empty">Pozisyonlar yükleniyor...</div>
            </div>
          ) : positions.length === 0 ? (
            <div className="upload-section">
              <div className="empty">Seçilen tarih ve depoda pozisyon bulunamadı.</div>
            </div>
          ) : !selectedPosition ? (
            <div className="upload-section">
              <div className="empty">Kontrol için pozisyon seçin.</div>
            </div>
          ) : (
            <div className="table-section">
              <div className="mutabakat">
                <div className="mutabakat-section-title">Bayi Havale Eşleme Kontrolü</div>
                <div className="mutabakat-meta">
                  <div className="mutabakat-meta-row">
                    <div className="mutabakat-label">Mutabakat Tarihi</div>
                    <div className="mutabakat-value">{selectedDataset.date ? formatDateTr(selectedDataset.date) : '-'}</div>
                  </div>
                  <div className="mutabakat-meta-row">
                    <div className="mutabakat-label">Netsis bakiyesi</div>
                    <div className="mutabakat-value">
                          {cariBalancesLoading
                            ? 'Yükleniyor… (Manim kontrolü ~15 sn)'
                            : cariBalancesError
                              ? `Hata: ${cariBalancesError}`
                              : bayiLiveAsOf
                                ? `${bayiLiveAsOfDate ? `Gün sonu • ${formatDateTr(bayiLiveAsOfDate)}` : `Anlık • ${formatDateTimeTr(bayiLiveAsOf)}`}${manimPendingError ? ' • Manim alınamadı' : ''}`
                                : '-'}
                          <button
                            className="btn btn-secondary btn-inline"
                            type="button"
                            disabled={cariBalancesLoading}
                            onClick={() => setBayiLiveRefreshTick((x) => x + 1)}
                          >
                            Yenile
                          </button>
                    </div>
                  </div>
                  <div className="mutabakat-meta-row">
                    <div className="mutabakat-label">ISMS Bakiye Tarihi</div>
                    <div className="mutabakat-value">
                      {ismsBalanceAsOfDate
                        ? `${formatDateTr(ismsBalanceAsOfDate)}${ismsBalancesLoading ? ' (yükleniyor...)' : ''}${ismsBalancesError ? ` (hata: ${ismsBalancesError})` : ''}`
                        : '-'}
                    </div>
                  </div>
                </div>

                <div className="bayi-match-table-wrap">
                  <table className="mini-table">
                    <thead>
                      <tr>
                        <th>Bayi Kodu</th>
                        <th>Bayi Adı</th>
                        <th className="td-num">Netsis Bakiyesi (anlık)</th>
                        <th className="td-num">ISMS Bakiyesi</th>
                        <th className="td-num">Fark</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bayiHavaleEslemeRows.length === 0 ? (
                        <tr>
                          <td colSpan={5} style={{ textAlign: 'center', color: 'var(--muted)' }}>
                            Kayıt yok
                          </td>
                        </tr>
                      ) : (
                        bayiHavaleEslemeRows.map((r) => (
                          <tr key={`${r.bayiKodu}|${r.bayi}`}>
                            <td>{r.bayiKodu}</td>
                            <td>{r.bayi}</td>
                            <td className="td-num"><NetsisBalanceCell value={r.netsisBakiyesi} dokum={r.netsisDokum} /></td>
                            <td className="td-num">{formatMoney(r.ismsBakiyesi)}</td>
                            <td className={`td-num ${Math.abs(r.fark) >= 0.01 ? "fark-var" : ""}`}>{formatMoney(r.fark)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </>
      ) : page === 'mutabakat' ? (
        <>
          <div className="header">
            <h1>{selectedPosition ?? 'Pozisyon seçilmedi'}</h1>
            <p>{selectedPosition ? `${selectedDataset.date ? formatDateTr(selectedDataset.date) : '-'} • ${selectedDataset.depot ? depotLabel(selectedDataset.depot) : '-'}` : 'Lütfen önce pozisyon seçin'}</p>
            {selectedPosition ? (
              <div className="mutabakat-header-totals">
                <div className="mutabakat-header-total-item">
                  <div className="mutabakat-header-total-label">Girilen Toplam</div>
                  <div className="mutabakat-header-total-value">{formatMoney(enteredTotal)}</div>
                </div>
                <div className="mutabakat-header-total-item">
                  <div className="mutabakat-header-total-label">Düzeltme</div>
                  <div className="mutabakat-header-total-value">{formatMoney(adjustmentTotal)}</div>
                </div>
                <div className={`mutabakat-header-total-item ${mutabakatFarkClass}`}>
                  <div className="mutabakat-header-total-label">Fark</div>
                  <div className="mutabakat-header-total-value">{formatMoney(mutabakatFark)}</div>
                </div>
              </div>
            ) : null}
            <div className="toast-stack">
              {status ? (
                <div className={`toast ${status.type}`}>
                  <div className="toast-message">{status.message}</div>
                  <button className="toast-close" type="button" onClick={() => setStatus(null)}>
                    ×
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          {!selectedPosition ? (
            <div className="upload-section">
              <div className="upload-box" style={{ justifyContent: 'space-between' }}>
                <div style={{ color: 'var(--text-2)' }}>Mutabakat için önce pozisyon seçmelisiniz.</div>
                <button className="btn btn-primary" type="button" onClick={() => setPage('main')}>
                  Pozisyon Seç
                </button>
              </div>
            </div>
          ) : (
            <div className="flow">
              <div className="flow-steps">
                <button className={`flow-step ${mutabakatStep === 0 ? 'active' : ''}`} type="button" onClick={() => setMutabakatStep(0)}>
                  1. Ödeme
                </button>
                <button className={`flow-step ${mutabakatStep === 1 ? 'active' : ''}`} type="button" onClick={() => setMutabakatStep(1)}>
                  2. Düzeltmeler
                </button>
                {temsilciGirisi ? null : <button
                  className={`flow-step ${mutabakatStep === 2 ? 'active' : ''}`}
                  type="button"
                  onClick={() => {
                    if (!validatePaymentInputs()) {
                      if (mutabakatStep !== 0) setMutabakatStep(0)
                      return
                    }
                    setMutabakatStep(2)
                  }}
                >
                  3. Bayi Havale Eşleme
                </button>}
                <button
                  className={`flow-step ${mutabakatStep === 3 ? 'active' : ''}`}
                  type="button"
                  onClick={() => {
                    if (!validatePaymentInputs()) {
                      if (mutabakatStep !== 0) setMutabakatStep(0)
                      return
                    }
                    setMutabakatStep(3)
                  }}
                >
                  {temsilciGirisi ? '3. Özet ve onay' : '4. Özet & İşlemler'}
                </button>
              </div>

              <div className="flow-body">
                {mutabakatStep === 1 ? (
                  <div className="mutabakat">
                    <div className="mutabakat-section-title">Düzeltme Kayıtları</div>
                    <div className="mutabakat-actions">
                      <button className="btn btn-secondary" type="button" onClick={addMutabakatAdjustment} disabled={girisKilitli}>
                        Kayıt Ekle
                      </button>
                    <div className="mutabakat-hint">{isWithinMutabakatDiffLimit ? `Fark limit içinde (${formatMoney(mutabakatDiffLimitTl)}).` : ''}</div>
                    </div>
                    <table className="mini-table duzeltme-tablosu tel-kart">
                      <thead>
                        <tr>
                          <th>Tip</th>
                          <th>Cari</th>
                          <th>Açıklama</th>
                          <th>Tutar</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {mutabakatAdjustments.length === 0 ? (
                          <tr>
                            <td colSpan={5} style={{ textAlign: 'center', color: 'var(--muted)' }}>
                              Kayıt yok
                            </td>
                          </tr>
                        ) : (
                          mutabakatAdjustments.map((a) => (
                            <tr key={a.id}>
                              <td data-ad="Tip">
                                <select
                                  value={a.type}
                                  onChange={(e) => {
                                    const nextType = e.target.value as MutabakatAdjustment['type']
                                    const rep = (representativeByPositionCode.get((selectedPosition ?? '').trim()) || selectedRepresentativeName).trim()
                                    const autoDescription =
                                      nextType === 'ACIK'
                                        ? rep
                                          ? `${rep} hesap açığı`
                                          : 'Hesap açığı'
                                        : nextType === 'FAZLA'
                                          ? rep
                                            ? `${rep} hesap fazlası`
                                            : 'Hesap fazlası'
                                          : null
                                    setMutabakatAdjustments((prev) =>
                                      prev.map((x) => {
                                        if (x.id !== a.id) return x
                                        const rawAmount = Number(x.amount) || 0
                                        const amount =
                                          nextType === 'ACIK'
                                            ? Math.abs(rawAmount)
                                            : nextType === 'FAZLA'
                                              ? -Math.abs(rawAmount)
                                              : nextType === 'GELMEYEN_HAVALE_NAKIT'
                                                ? Math.abs(rawAmount)
                                              : rawAmount
                                        const personel = (t: string) => t === 'ACIK' || t === 'FAZLA'
                                        // Personel carisi müşteri satırına, müşteri carisi personel satırına taşınmaz.
                                        const cari = personel(nextType) && personel(x.type) ? undefined : cariAlani(personel(nextType) ? temsilciCarisi(selectedPosition) : undefined)
                                        return { ...x, type: nextType, ...(autoDescription != null ? { description: autoDescription } : null), amount, ...cari }
                                      }),
                                    )
                                  }}
                                  disabled={girisKilitli}
                                >
                                  <option value="ACIK">Temsilci Açığı</option>
                                  <option value="FAZLA">Temsilci Fazlası</option>
                                  <option value="GELMEYEN_HAVALE_NAKIT">Gelmeyen Havale Nakit Alındı</option>
                                  <option value="HATALI_TAHSILAT">Hatalı Tahsilat</option>
                                  <option value="DIGER">Diğer</option>
                                </select>
                              </td>
                              <td data-ad="Cari">
                                {a.type === 'HATALI_TAHSILAT' || a.type === 'DIGER' ? (
                                  '-'
                                ) : (
                                  <CariSecici
                                    deger={a.cariKod ? { kod: a.cariKod, ad: a.cariAd ?? '' } : undefined}
                                    oneriler={a.type === 'GELMEYEN_HAVALE_NAKIT' ? pozisyonMusterileri : undefined}
                                    placeholder={a.type === 'GELMEYEN_HAVALE_NAKIT' ? 'Müşteri seçin' : 'Personel carisi seçin'}
                                    disabled={girisKilitli}
                                    onSec={(c) => setMutabakatAdjustments((prev) => prev.map((x) => (x.id === a.id ? { ...x, ...cariAlani(c) } : x)))}
                                  />
                                )}
                                {a.type === 'GELMEYEN_HAVALE_NAKIT' && a.cariKod && havalesiNakdeCevrilenler.has(a.cariKod) ? (
                                  <div className="mutabakat-hint">Bu müşterinin havalesi ayrıca nakde çevrilmiş. Aynı para iki kez girilmiş olabilir.</div>
                                ) : null}
                              </td>
                              <td data-ad="Açıklama">
                                <input
                                  value={a.description ?? ''}
                                  onChange={(e) => setMutabakatAdjustments((prev) => prev.map((x) => (x.id === a.id ? { ...x, description: e.target.value } : x)))}
                                  disabled={girisKilitli}
                                />
                              </td>
                              <td data-ad="Tutar">
                                <input
                                  type="number"
                                  step="0.01"
                                  value={a.amount || ''}
                                  onChange={(e) =>
                                    setMutabakatAdjustments((prev) =>
                                      prev.map((x) => {
                                        if (x.id !== a.id) return x
                                        const raw = parseTrDecimalInput(e.target.value)
                                        const next =
                                          x.type === 'ACIK'
                                            ? Math.abs(raw)
                                            : x.type === 'FAZLA'
                                              ? -Math.abs(raw)
                                              : x.type === 'GELMEYEN_HAVALE_NAKIT'
                                                ? Math.abs(raw)
                                                : raw
                                        return { ...x, amount: next }
                                      }),
                                    )
                                  }
                                  disabled={girisKilitli}
                                />
                              </td>
                              <td className="k-islem">
                                <button
                                  className="btn btn-secondary"
                                  type="button"
                                  onClick={() => setMutabakatAdjustments((prev) => prev.filter((x) => x.id !== a.id))}
                                  disabled={girisKilitli}
                                >
                                  Sil
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>

                    <div className="mutabakat-section-title">Fatura ve Tahsilatlar</div>
                    <div className="tabs">
                      <button className={`tab ${mutabakatCorrectionsTab === 'faturalar' ? 'active' : ''}`} type="button" onClick={() => setMutabakatCorrectionsTab('faturalar')}>
                        Tüm Faturalar
                      </button>
                      <button className={`tab ${mutabakatCorrectionsTab === 'tahsilatlar' ? 'active' : ''}`} type="button" onClick={() => setMutabakatCorrectionsTab('tahsilatlar')}>
                        Tüm Tahsilatlar
                      </button>
                    </div>

                    <div className="table-search">
                      <input value={mutabakatCorrectionsSearch} onChange={(e) => setMutabakatCorrectionsSearch(e.target.value)} placeholder="Ara (müşteri, vergi no, fatura no...)" />
                      <button className="btn btn-secondary" type="button" onClick={() => setMutabakatCorrectionsSearch('')} disabled={!mutabakatCorrectionsSearch.trim()}>
                        Temizle
                      </button>
                    </div>

                    {mutabakatCorrectionsTab === 'faturalar' ? (
                      <table className="mini-table tel-kart">
                        <thead>
                          <tr>
                            <th>Bayi Kodu</th>
                            <th>Müşteri</th>
                            <th>Vergi No</th>
                            <th>Fatura</th>
                            <th>Tutar</th>
                            <th>Ödeme Tipi</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {mutabakatInvoicesForEdit.length === 0 ? (
                            <tr>
                              <td colSpan={7} style={{ textAlign: 'center', color: 'var(--muted)' }}>
                                Kayıt yok
                              </td>
                            </tr>
                          ) : (
                            mutabakatInvoicesForEdit.map((inv) => {
                              const total = invoiceTotalAmount(inv)
                              const allocs = getInvoiceAllocations(inv, invoiceAllocations)
                              return (
                                <tr key={inv.code}>
                                  <td data-ad="Bayi">{bayiCodeOf(inv.customer)}</td>
                                  <td className="k-ad">{inv.customer.registeredName}</td>
                                  <td className="k-gizli">{inv.customer.taxNumber ?? '-'}</td>
                                  <td data-ad="Fatura">{inv.code}</td>
                                  <td className="k-tutar">{formatMoney(total)}</td>
                                  <td data-ad="Ödeme">{allocationSummary(allocs)}</td>
                                  <td className="k-islem">
                                    <button className="btn btn-secondary" type="button" onClick={() => setEditingInvoice(inv)}>
                                      Düzenle
                                    </button>
                                  </td>
                                </tr>
                              )
                            })
                          )}
                        </tbody>
                      </table>
                    ) : (
                      <table className="mini-table tel-kart">
                        <thead>
                          <tr>
                            <th>Bayi Kodu</th>
                            <th>Müşteri</th>
                            <th>Vergi No</th>
                            <th>Fatura</th>
                            <th>Tutar</th>
                            <th>Ödeme Tipi</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {mutabakatPaymentsForEdit.length === 0 ? (
                            <tr>
                              <td colSpan={7} style={{ textAlign: 'center', color: 'var(--muted)' }}>
                                Kayıt yok
                              </td>
                            </tr>
                          ) : (
                            mutabakatPaymentsForEdit.map((r) => (
                              <tr key={r.key}>
                                <td data-ad="Bayi">{bayiCodeOf(r.c.customer)}</td>
                                <td className="k-ad">{r.c.customer.registeredName}</td>
                                <td className="k-gizli">{r.c.customer.taxNumber ?? '-'}</td>
                                <td data-ad="Fatura">{r.c.invoiceCode ?? '-'}</td>
                                <td className="k-tutar">{formatMoney(r.c.amount ?? 0)}</td>
                                <td data-ad="Ödeme">{allocationSummary(r.allocs)}</td>
                                <td className="k-islem">
                                  <button className="btn btn-secondary" type="button" onClick={() => setEditingPayment({ collection: r.c, key: r.key })}>
                                    Düzenle
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    )}
                  </div>
                ) : mutabakatStep === 0 ? (
                  <div className="mutabakat">
                    <div className="mutabakat-meta">
                      <div className="mutabakat-meta-row">
                        <div className="mutabakat-label">Tarih</div>
                        <div className="mutabakat-value">{selectedDataset.date ? formatDateTr(selectedDataset.date) : '-'}</div>
                      </div>
                      <div className="mutabakat-meta-row">
                        <div className="mutabakat-label">Depo</div>
                        <div className="mutabakat-value">{selectedDataset.depot ? depotLabel(selectedDataset.depot) : '-'}</div>
                      </div>
                      <div className="mutabakat-meta-row">
                        <div className="mutabakat-label">Pozisyon</div>
                        <div className="mutabakat-value">{selectedPosition ?? '-'}</div>
                      </div>
                      <div className="mutabakat-meta-row">
                        <div className="mutabakat-label">Torba Tutarı</div>
                        <div className="mutabakat-value">{formatMoney(torbaTutariWithExtras)}</div>
                      </div>
                    </div>

                    <div className="mutabakat-choice">
                      <label className="mutabakat-radio">
                        <input
                          type="checkbox"
                          checked={cashEnabled}
                          disabled={girisKilitli}
                          onChange={(e) => {
                            const nextCash = e.target.checked
                            const nextBank = bankEnabled
                            if (!nextCash && !nextBank) return
                            setMutabakatMode(nextCash && nextBank ? 'KARMA' : nextCash ? 'NAKIT' : 'BANKA')
                          }}
                        />
                        <span>Nakit</span>
                      </label>
                      <label className="mutabakat-radio">
                        <input
                          type="checkbox"
                          checked={bankEnabled}
                          disabled={girisKilitli}
                          onChange={(e) => {
                            const nextBank = e.target.checked
                            const nextCash = cashEnabled
                            if (!nextCash && !nextBank) return
                            setMutabakatMode(nextCash && nextBank ? 'KARMA' : nextCash ? 'NAKIT' : 'BANKA')
                          }}
                        />
                        <span>Bankaya Yatan</span>
                      </label>
                    </div>

                    {cashEnabled ? (
                      <>
                        {temsilciGirisi ? null : (
                        <>
                        <div className="mutabakat-section-title">Kisan Sayım Fişi</div>
                        <div className="mutabakat-form">
                          <div className="mutabakat-field">
                            <label>Sayım Fişi</label>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                              <button
                                className="btn btn-secondary"
                                type="button"
                                disabled={girisKilitli}
                                onClick={() => {
                                  const d = cashReceiptModalDate || selectedDataset.date || new Date().toISOString().slice(0, 10)
                                  setCashReceiptModalDate(d)
                                  setCashReceiptModalSelectedIds(selectedCashReceiptIds)
                                  setCashReceiptModalOpen(true)
                                }}
                              >
                                Sayım Fişi Ekle
                              </button>
                              <button
                                className="btn btn-secondary"
                                type="button"
                                disabled={girisKilitli || selectedCashReceipts.length === 0}
                                onClick={() => setSelectedCashReceipts([])}
                              >
                                Temizle
                              </button>
                            </div>
                          </div>
                          <div className="mutabakat-field">
                            <label>Seçili Fiş</label>
                            <input value={selectedCashReceipts.length ? String(selectedCashReceipts.length) : ''} readOnly />
                          </div>
                          <div className="mutabakat-field">
                            <label>Fiş Toplamı</label>
                            <input value={selectedCashReceipts.length ? formatMoney(selectedCashReceipts.reduce((s, r) => s + (Number(r.totalAmount) || 0), 0)) : ''} readOnly />
                          </div>
                          <div className="mutabakat-field">
                            <label>Cihaz IP</label>
                            <input value={selectedCashDeviceIpText || selectedDepotCashDevice?.deviceIp || ''} readOnly />
                          </div>
                        </div>
                        {selectedCashReceipts.length > 0 ? (
                          <table className="mini-table">
                            <thead>
                              <tr>
                                <th>Fiş</th>
                                <th>İşlem Zamanı</th>
                                <th>Tutar</th>
                                <th></th>
                              </tr>
                            </thead>
                            <tbody>
                              {selectedCashReceipts.map((r) => (
                                <tr key={r.receiptId}>
                                  <td>{[r.autoNo ? `No ${r.autoNo}` : '', r.counterId ? `ID ${r.counterId}` : ''].filter(Boolean).join(' • ') || r.receiptId}</td>
                                  <td>{formatDateTimeTr(r.transactionDateTime || r.displayTime)}</td>
                                  <td>{formatMoney(Number(r.totalAmount) || 0)}</td>
                                  <td>
                                    <button
                                      className="btn btn-secondary"
                                      type="button"
                                      disabled={girisKilitli}
                                      onClick={() => {
                                        setSelectedCashReceipts((prev) => {
                                          const next = prev.filter((x) => x.receiptId !== r.receiptId)
                                          if (next.length > 0) setBanknoteCounts(sumBanknoteCountsFromReceipts(next))
                                          return next
                                        })
                                      }}
                                    >
                                      Çıkar
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        ) : (
                          <div className="mutabakat-hint">İsterseniz birden fazla sayım fişi ekleyebilirsiniz. Fiş seçmezseniz manuel giriş yapabilirsiniz.</div>
                        )}
                        {cashCountLoading ? <div className="mutabakat-hint">Sayımlar yükleniyor...</div> : null}
                        {!cashCountLoading && cashCountReceipts.length === 0 ? (
                          <div className="mutabakat-hint">Bu depo/tarih için kullanılabilir sayım bulunamadı.</div>
                        ) : null}
                        </>
                        )}
                        <div className="mutabakat-section-title">Banknot Döküm Listesi</div>
                        <table className="mini-table">
                          <thead>
                            <tr>
                              <th>Banknot</th>
                              <th>Adet / Tutar</th>
                              <th>Tutar</th>
                            </tr>
                          </thead>
                          <tbody>
                            {BANKNOTES.map((d) => {
                              const entered = banknoteCounts[d] ?? 0
                              const isNikel = d === 1
                              const total = isNikel ? entered : d * entered
                              return (
                                <tr key={d}>
                                  <td>{banknoteLabel(d)}</td>
                                  <td>
                                    <input
                                      type="number"
                                      inputMode={isNikel ? 'decimal' : 'numeric'}
                                      enterKeyHint="next"
                                      data-banknot={d}
                                      aria-label={`${banknoteLabel(d)} ${isNikel ? 'tutarı' : 'adedi'}`}
                                      onKeyDown={banknottaEnter}
                                      min={0}
                                      step={isNikel ? '0.01' : '1'}
                                      value={entered || ''}
                                      disabled={girisKilitli}
                                      onChange={(e) => {
                                        const next = Math.max(0, parseTrDecimalInput(e.target.value))
                                        setBanknoteCounts((prev) => ({ ...prev, [d]: next }))
                                      }}
                                    />
                                  </td>
                                  <td>{formatMoney(total)}</td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </>
                    ) : null}

                    {bankEnabled && currentUser && selectedDataset.date ? (
                      <BankayaYatan
                        key={pozisyonAnahtari}
                        userName={currentUser.userName}
                        tarih={selectedDataset.date}
                        temsilci={selectedRepresentativeName}
                        dekontlar={dekontlar}
                        onDekontlar={dekontlariDegistir}
                        kilitli={girisKilitli}
                        yalnizAdi={temsilciGirisi}
                        hata={fieldErrors.dekont ?? ''}
                      />
                    ) : null}
                  </div>
                ) : mutabakatStep === 2 ? (
                  <div className="mutabakat">
                    <div className="mutabakat-section-title">Bayi Havale Eşleme</div>
                    <div className="mutabakat-meta">
                      <div className="mutabakat-meta-row">
                        <div className="mutabakat-label">Mutabakat Tarihi</div>
                        <div className="mutabakat-value">{selectedDataset.date ? formatDateTr(selectedDataset.date) : '-'}</div>
                      </div>
                      <div className="mutabakat-meta-row">
                        <div className="mutabakat-label">Netsis bakiyesi</div>
                        <div className="mutabakat-value">
                          {cariBalancesLoading
                            ? 'Yükleniyor… (Manim kontrolü ~15 sn)'
                            : cariBalancesError
                              ? `Hata: ${cariBalancesError}`
                              : bayiLiveAsOf
                                ? `${bayiLiveAsOfDate ? `Gün sonu • ${formatDateTr(bayiLiveAsOfDate)}` : `Anlık • ${formatDateTimeTr(bayiLiveAsOf)}`}${manimPendingError ? ' • Manim alınamadı' : ''}`
                                : '-'}
                          <button
                            className="btn btn-secondary btn-inline"
                            type="button"
                            disabled={cariBalancesLoading}
                            onClick={() => setBayiLiveRefreshTick((x) => x + 1)}
                          >
                            Yenile
                          </button>
                        </div>
                      </div>
                      <div className="mutabakat-meta-row">
                        <div className="mutabakat-label">ISMS Bakiye Tarihi</div>
                        <div className="mutabakat-value">
                          {ismsBalanceAsOfDate
                            ? `${formatDateTr(ismsBalanceAsOfDate)}${ismsBalancesLoading ? ' (yükleniyor...)' : ''}${ismsBalancesError ? ` (hata: ${ismsBalancesError})` : ''}`
                            : '-'}
                        </div>
                      </div>
                    </div>

                    <div className="bayi-match-table-wrap">
                      <table className="mini-table">
                        <thead>
                          <tr>
                            <th>Bayi Kodu</th>
                            <th>Bayi Adı</th>
                            <th className="td-num">Netsis Bakiyesi (anlık)</th>
                            <th className="td-num">ISMS Bakiyesi</th>
                            <th className="td-num">Fark</th>
                          </tr>
                        </thead>
                        <tbody>
                          {bayiHavaleEslemeRows.length === 0 ? (
                            <tr>
                              <td colSpan={5} style={{ textAlign: 'center', color: 'var(--muted)' }}>
                                Kayıt yok
                              </td>
                            </tr>
                          ) : (
                            bayiHavaleEslemeRows.map((r) => (
                              <tr key={`${r.bayiKodu}|${r.bayi}`}>
                                <td>{r.bayiKodu}</td>
                                <td>{r.bayi}</td>
                                <td className="td-num"><NetsisBalanceCell value={r.netsisBakiyesi} dokum={r.netsisDokum} /></td>
                                <td className="td-num">{formatMoney(r.ismsBakiyesi)}</td>
                                <td className={`td-num ${Math.abs(r.fark) >= 0.01 ? "fark-var" : ""}`}>{formatMoney(r.fark)}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="mutabakat">
                    <div className="mutabakat-section-title">Özet</div>
                    <div className="mutabakat-meta">
                      <div className="mutabakat-meta-row">
                        <div className="mutabakat-label">Torba Tutarı</div>
                        <div className="mutabakat-value">{formatMoney(torbaTutariWithExtras)}</div>
                      </div>
                      <div className="mutabakat-meta-row">
                        <div className="mutabakat-label">Nakit Toplam</div>
                        <div className="mutabakat-value">{cashEnabled ? formatMoney(cashTotal) : '-'}</div>
                      </div>
                      <div className="mutabakat-meta-row">
                        <div className="mutabakat-label">Bankaya Yatan</div>
                        <div className="mutabakat-value">{bankEnabled ? formatMoney(dekontToplami(dekontlar)) : '-'}</div>
                      </div>
                      <div className="mutabakat-meta-row">
                        <div className="mutabakat-label">Girilen Toplam</div>
                        <div className="mutabakat-value">{formatMoney(enteredTotal)}</div>
                      </div>
                      <div className="mutabakat-meta-row">
                        <div className="mutabakat-label">Düzeltme</div>
                        <div className="mutabakat-value">{formatMoney(adjustmentTotal)}</div>
                      </div>
                      <div className="mutabakat-meta-row">
                        <div className="mutabakat-label">Fark</div>
                        <div className="mutabakat-value">{formatMoney(mutabakatFark)}</div>
                      </div>
                    </div>

                    <div className="mutabakat-actions-bar">
                      <div className="mutabakat-actions">
                      <OnayAdimi
                        key={pozisyonAnahtari}
                        kayit={mutabakatSaved}
                        temsilci={temsilciGirisi}
                        onaylayabilir={onaylayabilir(currentUser.roleCode)}
                        farkUygun={isWithinMutabakatDiffLimit}
                        hazir={!!pozisyonAnahtari && !!summaryTotals}
                        onKaydet={saveMutabakatData}
                        onOnayaGonder={kaydetVeGonder}
                        onGeriCek={() => onayIste('geri-cek', 'Hesap geri çekildi, düzenleyebilirsiniz')}
                        onKapat={completeMutabakatData}
                        onGeriGonder={(neden) => onayIste('geri-gonder', 'Hesap temsilciye geri gönderildi', neden)}
                      />
                      <button className="btn btn-secondary" type="button" onClick={() => mutabakatSaved && raporuAc(mutabakatSaved)} disabled={!mutabakatSaved || mutabakatSaved.status !== 'COMPLETED'}>
                        Mutabakat raporu
                      </button>
                      {mutabakatSaved?.status === 'COMPLETED' && currentUser?.roleCode === 'ADMIN' ? (
                        <button className="btn btn-secondary" type="button" onClick={reopenMutabakatData}>
                          Hesabı yeniden aç
                        </button>
                      ) : null}
                      {mutabakatSaved?.status === 'COMPLETED' ? (
                        nextPositionCode ? (
                          <button className="btn btn-primary" type="button" onClick={goToNextPosition}>
                            Sonraki pozisyon: {nextPositionCode} →
                          </button>
                        ) : (
                          <div className="mutabakat-status">Bu tarih ve depodaki tüm pozisyonlar tamamlandı.</div>
                        )
                      ) : null}
                      <div className="mutabakat-status">
                        {mutabakatSaved ? (mutabakatSaved.status === 'COMPLETED' ? 'Durum: Tamamlandı' : mutabakatSaved.onay ? 'Durum: Onay bekliyor' : 'Durum: Taslak') : 'Durum: Kayıt yok'}
                        {mutabakatLastSavedText ? ` • Son kayıt: ${mutabakatLastSavedText}` : ''}
                      </div>
                      </div>
                    </div>

                    {temsilciGirisi ? null : <details className="mutabakat-details">
                      <summary>Arşiv Kayıtları</summary>
                      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 10 }}>
                        <button className="btn btn-secondary" type="button" onClick={loadMutabakatArchive} disabled={mutabakatArchiveLoading}>
                          Yenile
                        </button>
                        <div className="mutabakat-status">
                          {mutabakatArchiveLoading ? 'Yükleniyor...' : mutabakatArchiveError ? `Hata: ${mutabakatArchiveError}` : `Kayıt: ${mutabakatArchiveRows.length}`}
                        </div>
                      </div>
                      <table className="mini-table">
                        <thead>
                          <tr>
                            <th>Tarih</th>
                            <th>İşlem</th>
                            <th>Kullanıcı</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {mutabakatArchiveRows.length === 0 ? (
                            <tr>
                              <td colSpan={4} style={{ textAlign: 'center', color: 'var(--muted)' }}>
                                Kayıt yok
                              </td>
                            </tr>
                          ) : (
                            mutabakatArchiveRows.map((r) => (
                              <tr key={String(r.archiveId)}>
                                <td>{formatDateTimeTr(r.createdAt)}</td>
                                <td>{r.action === 'COMPLETE' ? 'Tamamla' : 'Kaydet'}</td>
                                <td>{r.createdBy || '-'}</td>
                                <td>
                                  <button className="btn btn-secondary" type="button" onClick={() => openMutabakatArchiveItem(r)}>
                                    Görüntüle
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </details>}

                    <details className="mutabakat-details">
                      <summary>Ödeme Tipi Değişen Faturalar</summary>
                      <table className="mini-table">
                        <thead>
                          <tr>
                            <th>Bayi Kodu</th>
                            <th>Bayi</th>
                            <th>Fatura</th>
                            <th>Önceki Dağılım</th>
                            <th>Yeni Dağılım</th>
                          </tr>
                        </thead>
                        <tbody>
                          {positionInvoices.filter((inv) => Array.isArray(invoiceAllocations[inv.code]) && (invoiceAllocations[inv.code]?.length ?? 0) > 0).length === 0 ? (
                            <tr>
                              <td colSpan={5} style={{ textAlign: 'center', color: 'var(--muted)' }}>
                                Kayıt yok
                              </td>
                            </tr>
                          ) : (
                            positionInvoices
                              .filter((inv) => Array.isArray(invoiceAllocations[inv.code]) && (invoiceAllocations[inv.code]?.length ?? 0) > 0)
                              .map((inv) => {
                                const before = deriveInvoiceAllocations(inv)
                                const after = getInvoiceAllocations(inv, invoiceAllocations)
                                return (
                                  <tr key={inv.code}>
                                    <td>{bayiCodeOf(inv.customer)}</td>
                                    <td>{inv.customer.registeredName}</td>
                                    <td>{inv.code}</td>
                                    <td>{allocationSummary(before)}</td>
                                    <td>{allocationSummary(after)}</td>
                                  </tr>
                                )
                              })
                          )}
                        </tbody>
                      </table>
                    </details>

                    <details className="mutabakat-details">
                      <summary>Ödeme Tipi Değişen Tahsilatlar</summary>
                      <table className="mini-table">
                        <thead>
                          <tr>
                            <th>Bayi Kodu</th>
                            <th>Bayi</th>
                            <th>Fatura</th>
                            <th>Önceki Dağılım</th>
                            <th>Yeni Dağılım</th>
                          </tr>
                        </thead>
                        <tbody>
                          {positionCollections.filter((c) => {
                            const key = c.paymentKey ?? computePaymentKey(c.invoiceCode ?? '', c)
                            return Array.isArray(paymentAllocations[key]) && (paymentAllocations[key]?.length ?? 0) > 0
                          }).length === 0 ? (
                            <tr>
                              <td colSpan={5} style={{ textAlign: 'center', color: 'var(--muted)' }}>
                                Kayıt yok
                              </td>
                            </tr>
                          ) : (
                            positionCollections
                              .filter((c) => {
                                const key = c.paymentKey ?? computePaymentKey(c.invoiceCode ?? '', c)
                                return Array.isArray(paymentAllocations[key]) && (paymentAllocations[key]?.length ?? 0) > 0
                              })
                              .map((c) => {
                                const key = c.paymentKey ?? computePaymentKey(c.invoiceCode ?? '', c)
                                const before = derivePaymentAllocations(c)
                                const after = getPaymentAllocations(key, c, paymentAllocations)
                                return (
                                  <tr key={key}>
                                    <td>{bayiCodeOf(c.customer)}</td>
                                    <td>{c.customer.registeredName}</td>
                                    <td>{c.invoiceCode ?? '-'}</td>
                                    <td>{allocationSummary(before)}</td>
                                    <td>{allocationSummary(after)}</td>
                                  </tr>
                                )
                              })
                          )}
                        </tbody>
                      </table>
                    </details>

                    <details className="mutabakat-details">
                      <summary>Havale Tipli Faturalar</summary>
                      <table className="mini-table">
                        <thead>
                          <tr>
                            <th>Bayi Kodu</th>
                            <th>Bayi</th>
                            <th>Tutar</th>
                          </tr>
                        </thead>
                        <tbody>
                          {havaleInvoicesByBayi.length === 0 ? (
                            <tr>
                              <td colSpan={3} style={{ textAlign: 'center', color: 'var(--muted)' }}>
                                Kayıt yok
                              </td>
                            </tr>
                          ) : (
                            havaleInvoicesByBayi.map((r) => (
                              <tr key={`${r.bayiKodu}|${r.bayi}`}>
                                <td>{r.bayiKodu}</td>
                                <td>{r.bayi}</td>
                                <td>{formatMoney(r.total)}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </details>

                    <details className="mutabakat-details">
                      <summary>Vadeli Tahsilat Havaleleri</summary>
                      <table className="mini-table">
                        <thead>
                          <tr>
                            <th>Bayi Kodu</th>
                            <th>Bayi</th>
                            <th>Tutar</th>
                          </tr>
                        </thead>
                        <tbody>
                          {vadeliTahsilatHavaleleriByBayi.length === 0 ? (
                            <tr>
                              <td colSpan={3} style={{ textAlign: 'center', color: 'var(--muted)' }}>
                                Kayıt yok
                              </td>
                            </tr>
                          ) : (
                            vadeliTahsilatHavaleleriByBayi.map((r) => (
                              <tr key={`${r.bayiKodu}|${r.bayi}`}>
                                <td>{r.bayiKodu}</td>
                                <td>{r.bayi}</td>
                                <td>{formatMoney(r.total)}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </details>
                  </div>
                )}
              </div>

              <div className="flow-footer">
                <button
                  className="btn btn-secondary"
                  type="button"
                  onClick={() => setMutabakatStep((s) => (s === 0 ? 0 : temsilciGirisi && s === 3 ? 1 : ((s - 1) as 0 | 1 | 2 | 3)))}
                  disabled={mutabakatStep === 0}
                >
                  Geri
                </button>
                <button
                  className="btn btn-primary"
                  type="button"
                  onClick={() => {
                    if (mutabakatStep === 0 && !validatePaymentInputs()) return
                    setMutabakatStep((s) => (s === 3 || (temsilciGirisi && s === 1) ? 3 : ((s + 1) as 0 | 1 | 2 | 3)))
                  }}
                  disabled={mutabakatStep === 3}
                >
                  İleri
                </button>
              </div>
            </div>
          )}
        </>
      ) : !selectedPosition ? (
        <>

          <div className="toolbar">
            <div className="toolbar-filters">
            <div className="filter-group">
              <label>Tarih</label>
              <select
                value={selectedDate}
                onChange={(e) => {
                  setSelectedDate(e.target.value)
                  setSelectedPosition(null)
                  setTypeFilter(null)
                  setPositionTab('faturalar')
                }}
              >
                <option value="">Seçiniz</option>
                {dateOptions.map((d) => (
                  <option key={d} value={d}>
                    {formatDateTr(d)}
                  </option>
                ))}
              </select>
            </div>
            <div className="filter-group">
              <label>Depo</label>
              <select
                value={selectedDepot}
                disabled={!selectedDate.trim() || depotOptions.length === 0}
                onChange={(e) => {
                  setSelectedDepot(e.target.value)
                  setSelectedPosition(null)
                  setTypeFilter(null)
                  setPositionTab('faturalar')
                }}
              >
                <option value="">Seçiniz</option>
                {depotOptions.map((d) => (
                  <option key={d} value={d}>
                    {depotLabel(d)}
                  </option>
                ))}
              </select>
            </div>
            </div>
            {temsilciGirisi ? null : <button
              className={`btn ${importOpen ? 'btn-secondary' : 'btn-primary'}`}
              type="button"
              aria-expanded={importOpen || positions.length === 0}
              onClick={() => setImportOpen((v) => !v)}
            >
              <IconUpload />
              {importOpen ? 'Yüklemeyi gizle' : 'Dosya yükle'}
            </button>}
          </div>

          {temsilciGirisi && !positionsLoading && positions.length === 0 ? <div className="empty-state">Bu gün için size tanımlı pozisyon yok. Başka bir tarih seçin ya da muhasebeye bildirin.</div> : null}
          {!temsilciGirisi && (importOpen || importBusy || positions.length === 0) ? (
          <div className="upload-section import-panel">
            <div className="import-header">
              <div>
                <div className="import-title">JSON Yükleme</div>
                <div className="import-subtitle">Dosyalar sunucuya gönderilir, import işlemi arka planda yürür.</div>
              </div>
              {importBusy ? <div className="import-badge">İşleniyor • %{importProgressPercent}</div> : importJobFiles.length > 0 ? <div className="import-badge done">Son durum hazır</div> : null}
            </div>

            <div className="import-actions">
              <input
                key={fileInputKey}
                type="file"
                accept=".json"
                multiple
                disabled={importBusy}
                onChange={(e) => setSelectedFiles(Array.from(e.target.files ?? []))}
              />
              <button className="btn btn-primary" type="button" onClick={onUpload} disabled={importBusy}>
                {importBusy ? 'Yükleniyor...' : 'JSON Yükle (SQL)'}
              </button>
            </div>
            {importBusy ? (
              <div className="import-progress" aria-label="Import ilerleme">
                <div className="import-progress-bar" style={{ width: `${Math.min(100, Math.max(0, importProgressPercent))}%` }} />
              </div>
            ) : null}
            {selectedFiles.length > 0 ? (
              <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 240 }}>
                    <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-2)' }}>Tüm dosyalar için depo</label>
                    <input
                      list="depot-list"
                      value={uploadBulkDepot}
                      onChange={(e) => setUploadBulkDepot(e.target.value)}
                      placeholder="depo kodu"
                    />
                  </div>
                  <button
                    className="btn btn-secondary"
                    type="button"
                    onClick={() => {
                      const value = uploadBulkDepot.trim()
                      if (!value) return
                      setUploadDepotMap(Object.fromEntries(selectedFiles.map((f) => [f.name, value])))
                    }}
                  >
                    Tümüne Uygula
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {selectedFiles.map((f) => (
                    <div key={f.name} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <div style={{ flex: 1, minWidth: 240, color: 'var(--text)' }}>{f.name}</div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 180 }}>
                        <label style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-2)' }}>Depo</label>
                        <input
                          list="depot-list"
                          value={uploadDepotMap[f.name] ?? ''}
                          onChange={(e) => setUploadDepotMap((prev) => ({ ...prev, [f.name]: e.target.value }))}
                          placeholder="depo kodu"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <datalist id="depot-list">
                  {allDepotOptions.map((d) => (
                    <option key={d} value={d}>
                      {depotLabel(d)}
                    </option>
                  ))}
                </datalist>
              </div>
            ) : null}
            {importJobFiles.length > 0 ? (
              <details className="import-details" open={importBusy}>
                <summary>Import Pozisyon Durumu</summary>
                <div className="import-files">
                  {importJobFiles.map((f) => (
                    <div key={f.fileName} className="import-file">
                      <div className="import-file-header">
                        <div className="import-file-name">{f.fileName}</div>
                        <div className="import-file-percent">%{f.progressPercent ?? 0}</div>
                      </div>
                      <div className="import-positions">
                        {(f.positions ?? []).map((p) => {
                          const done = p.processedInvoices + p.processedCollections
                          const total = p.totalInvoices + p.totalCollections
                          const isDone = p.status === 'imported' || p.status === 'updated'
                          const isSkipped = p.status === 'same'
                          return (
                            <div key={`${f.fileName}-${p.positionCode}`} className={`import-position ${isDone ? 'done' : isSkipped ? 'skipped' : p.status}`} title={p.message}>
                              <div className="import-position-left">
                                <span>{p.positionCode}</span>
                                {isDone ? <span className="import-position-mark done">✓</span> : null}
                                {isSkipped ? <span className="import-position-mark skipped">⏭</span> : null}
                              </div>
                              <div className="import-position-right">
                                {p.status === 'locked' || p.status === 'failed' ? p.message : `%${p.progressPercent} (${done}/${total})`}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </details>
            ) : null}
            {status ? (
              <div className={`import-status toast ${status.type}`}>
                <div className="toast-message">{status.message}</div>
                <button className="toast-close" type="button" onClick={() => setStatus(null)}>
                  ×
                </button>
              </div>
            ) : null}
          </div>
          ) : status ? (
            <div className="toast-stack">
              <div className={`toast ${status.type}`}>
                <div className="toast-message">{status.message}</div>
                <button className="toast-close" type="button" onClick={() => setStatus(null)}>
                  ×
                </button>
              </div>
            </div>
          ) : null}

          {!positionsLoading && positions.length > 0 ? (
            <>
              <div className="kpi-row">
                <div className="kpi">
                  <div className="kpi-label">Toplam torba</div>
                  <div className="kpi-value">{formatMoney(totalTorba)}</div>
                  <div className="kpi-foot">{queueSummary.total} pozisyon</div>
                </div>
                <div className="kpi kpi-progress">
                  <div className="kpi-label">Tamamlanan</div>
                  <div className="kpi-value">
                    {queueSummary.completed}
                    <span className="kpi-value-sub"> / {queueSummary.total}</span>
                  </div>
                  <div
                    className="queue-ledger"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={queueSummary.total}
                    aria-valuenow={queueSummary.completed}
                    aria-label="Tamamlanan pozisyonlar"
                  >
                    {positions.map((p) => {
                      const st = positionQueueStatus(p, mutabakatDiffLimitTl)
                      return (
                        <button
                          key={p.code}
                          type="button"
                          className={`queue-seg status-${st}`}
                          title={`${p.code}: ${QUEUE_STATUS_LABEL[st]}`}
                          aria-label={`${p.code}, ${QUEUE_STATUS_LABEL[st]}`}
                          onClick={() => {
                            setSelectedPosition(p.code)
                            setTypeFilter(null)
                            setPositionTab('faturalar')
                          }}
                        />
                      )
                    })}
                  </div>
                </div>
                <div className={`kpi ${queueSummary.counts.pending + queueSummary.counts.draft > 0 ? 'kpi-warn' : ''}`}>
                  <div className="kpi-label">Açık pozisyon</div>
                  <div className="kpi-value">{queueSummary.counts.pending + queueSummary.counts.draft + queueSummary.counts.diff}</div>
                  <div className="kpi-foot">
                    {queueSummary.counts.pending} bekliyor, {queueSummary.counts.draft} yarım
                  </div>
                </div>
                <div className={`kpi ${queueSummary.counts.diff > 0 ? 'kpi-bad' : ''}`}>
                  <div className="kpi-label">Fark var</div>
                  <div className="kpi-value">{queueSummary.counts.diff}</div>
                  <div className="kpi-foot">{queueSummary.counts.diff > 0 ? 'Limit dışında fark' : 'Limit dışı fark yok'}</div>
                </div>
              </div>

              <div className="section-head">
                <h2 className="section-title">
                  Pozisyonlar <span className="section-count">{visiblePositions.length}</span>
                </h2>
                <div className="queue-filters" role="group" aria-label="Duruma göre filtrele">
                  <button
                    type="button"
                    className={`queue-chip ${queueFilter === 'all' ? 'active' : ''}`}
                    aria-pressed={queueFilter === 'all'}
                    onClick={() => setQueueFilter('all')}
                  >
                    Tümü <span className="queue-chip-count">{queueSummary.total}</span>
                  </button>
                  {QUEUE_STATUS_ORDER.map((st) => (
                    <button
                      key={st}
                      type="button"
                      className={`queue-chip status-${st} ${queueFilter === st ? 'active' : ''}`}
                      aria-pressed={queueFilter === st}
                      disabled={queueSummary.counts[st] === 0 && queueFilter !== st}
                      onClick={() => setQueueFilter(queueFilter === st ? 'all' : st)}
                    >
                      <span className="queue-chip-dot" aria-hidden="true" />
                      {QUEUE_STATUS_LABEL[st]} <span className="queue-chip-count">{queueSummary.counts[st]}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : null}

          <div className="position-list">
            {positionsLoading ? (
              <div className="empty">Pozisyonlar yükleniyor...</div>
            ) : !selectedDataset.date ? (
              <div className="empty">Önce tarih seçin.</div>
            ) : !selectedDataset.depot ? (
              <div className="empty">Önce depo seçin.</div>
            ) : positions.length === 0 ? (
              <div className="empty">Önce JSON yükleyin.</div>
            ) : visiblePositions.length === 0 ? (
              <div className="empty">
                Bu durumda pozisyon yok.{' '}
                <button className="btn btn-secondary" type="button" onClick={() => setQueueFilter('all')}>
                  Tümünü göster
                </button>
              </div>
            ) : (
              visiblePositions.map((p) => {
                const qs = positionQueueStatus(p, mutabakatDiffLimitTl)
                const open = () => {
                  setSelectedPosition(p.code)
                  setTypeFilter(null)
                  setPositionTab('faturalar')
                }
                return (
                <div
                  key={p.code}
                  className={`card queue-${qs} ${qs === 'completed' ? 'completed' : ''}`}
                  role="button"
                  tabIndex={0}
                  aria-label={`Pozisyon ${p.code}, ${QUEUE_STATUS_LABEL[qs]}`}
                  onClick={open}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      open()
                    }
                  }}
                >
                  <div className="card-top">
                    <span className="card-code">{p.code}</span>
                    <span className={`queue-badge status-${qs}`}>
                      {QUEUE_STATUS_LABEL[qs]}
                      {qs === 'diff' ? ` ${formatMoney(Number(p.mutabakatDiff) || 0)}` : ''}
                    </span>
                  </div>
                  <div className="card-desc">{p.description || '—'}</div>
                  <div className="card-rep">{representativeByPositionCode.get(p.code) || 'Temsilci atanmamış'}</div>
                  <div className="card-bottom">
                    <span className="card-meta">{p.invoiceCount} fatura</span>
                    <span className="card-amount">
                      <small>Torba</small>
                      {formatMoney(Number(p.torbaTutari ?? 0))}
                    </span>
                  </div>
                </div>
                )
              })
            )}
          </div>
        </>
      ) : (
        <>
          <div className="header">
            <p>
              {selectedDataset.date ? formatDateTr(selectedDataset.date) : '-'} • {selectedDataset.depot ? depotLabel(selectedDataset.depot) : '-'} •{' '}
              {representativeByPositionCode.get(selectedPosition ?? '') || 'Temsilci atanmamış'}
            </p>
            <div className="toast-stack">
              {status ? (
                <div className={`toast ${status.type}`}>
                  <div className="toast-message">{status.message}</div>
                  <button className="toast-close" type="button" onClick={() => setStatus(null)}>
                    ×
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="table-section">
            <div className="tabs">
              <button
                className={`tab ${positionTab === 'faturalar' ? 'active' : ''}`}
                type="button"
                onClick={() => {
                  setPositionTab('faturalar')
                  setTypeFilter(null)
                  setDetailSearch('')
                }}
              >
                Faturalar
              </button>
              <button
                className={`tab ${positionTab === 'tahsilatlar' ? 'active' : ''}`}
                type="button"
                onClick={() => {
                  setPositionTab('tahsilatlar')
                  setTypeFilter(null)
                  setDetailSearch('')
                }}
              >
                Tahsilatlar
              </button>
            </div>

            <div className="table-header">
              <span className="table-title">{positionTab === 'faturalar' ? 'Özet (Faturalar)' : 'Özet (Tahsilatlar)'}</span>
              <div className="actions">
                <button className="btn btn-secondary" type="button" onClick={openMutabakat} disabled={!summaryTotals}>
                  Mutabakat Ekranı
                </button>
              </div>
            </div>

            <div className="table-scroll">
              {summaryTotals ? (
                <div className="summary-table">
                  <div
                    className="summary-row clickable"
                    onClick={() => {
                      setPositionTab('faturalar')
                      setTypeFilter('HAVALE')
                    }}
                  >
                    <div>HAVALE</div>
                    <div>{formatMoney(summaryTotals.havaleTutari)}</div>
                  </div>
                  {summaryTotals.iskontoToplam > 0 ? (
                    <div className="summary-row">
                      <div>İSKONTO TOPLAMI</div>
                      <div>{formatMoney(summaryTotals.iskontoToplam)}</div>
                    </div>
                  ) : null}
                  <div
                    className="summary-row clickable"
                    onClick={() => {
                      setPositionTab('faturalar')
                      setTypeFilter('NAKIT')
                    }}
                  >
                    <div>NAKİT TOPLAM</div>
                    <div>{formatMoney(summaryTotals.nakitToplam)}</div>
                  </div>
                  <div
                    className="summary-row clickable"
                    onClick={() => {
                      setPositionTab('tahsilatlar')
                      setTypeFilter('VADETAHHAV')
                    }}
                  >
                    <div>VADELİ TAHSİLAT HAVALE</div>
                    <div>{formatMoney(summaryTotals.vadeliTahsilatHavale)}</div>
                  </div>
                  <div className="summary-row total">
                    <div>TOPLAM NAKİT (Torba Tutarı)</div>
                    <div>{formatMoney(torbaTutariWithExtras)}</div>
                  </div>
                  <div className="summary-row">
                    <div>FARK (Mutabakat)</div>
                    <div>{mutabakatSaved ? formatMoney(mutabakatSaved.diffAmount) : '-'}</div>
                  </div>
                </div>
              ) : null}

              <div className="table-search">
                <input
                  value={detailSearch}
                  onChange={(e) => setDetailSearch(e.target.value)}
                  placeholder={positionTab === 'faturalar' ? 'Ara (müşteri, vergi no, fatura no...)' : 'Ara (müşteri, vergi no, fatura no...)'}
                />
                <button className="btn btn-secondary" type="button" onClick={() => setDetailSearch('')} disabled={!detailSearch.trim()}>
                  Temizle
                </button>
              </div>

              <div className="table-wrapper">
                {positionTab === 'faturalar' ? (
                  <table className="tel-kart">
                    <thead>
                      <tr>
                        <th>Müşteri</th>
                        <th>Vergi No</th>
                        <th>Tutar</th>
                        <th>Ödeme Tipi</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailInvoices.length === 0 ? (
                        <tr>
                          <td colSpan={5} style={{ textAlign: 'center', color: 'var(--muted)' }}>
                            Detay bulunamadı
                          </td>
                        </tr>
                      ) : (
                        detailInvoices.map((inv) => {
                          const total = invoiceTotalAmount(inv)
                          const allocs = getInvoiceAllocations(inv, invoiceAllocations)
                          const selectedAmount = typeFilter ? allocationAmountForType(allocs, typeFilter) : total
                          return (
                            <tr key={inv.code}>
                              <td className="k-ad">{inv.customer.registeredName}</td>
                              <td data-ad="Vergi no">{inv.customer.taxNumber}</td>
                              <td className="k-tutar">{formatMoney(total)}</td>
                              <td data-ad="Ödeme">{typeFilter ? `${paymentTypeLabel(typeFilter)}: ${formatMoney(selectedAmount)}` : allocationSummary(allocs)}</td>
                              <td className="k-islem">
                                <button className="btn btn-secondary" type="button" onClick={() => setEditingInvoice(inv)}>
                                  Düzenle
                                </button>
                              </td>
                            </tr>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                ) : (
                  <table className="tel-kart">
                    <thead>
                      <tr>
                        <th>Müşteri</th>
                        <th>Ödeme Tipi</th>
                        <th>Tutar</th>
                        <th>Tarih</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailPayments.length === 0 ? (
                        <tr>
                          <td colSpan={5} style={{ textAlign: 'center', color: 'var(--muted)' }}>
                            Detay bulunamadı
                          </td>
                        </tr>
                      ) : (
                        detailPayments.map((r) => {
                          const selectedAmount = typeFilter ? allocationAmountForType(r.allocs, typeFilter) : r.c.amount
                          return (
                            <tr key={r.key}>
                              <td className="k-ad">{r.c.customer.registeredName}</td>
                              <td data-ad="Ödeme">{typeFilter ? paymentTypeLabel(typeFilter) : r.c.paymentFormDescription ?? r.c.paymentFormCode ?? '-'}</td>
                              <td className="k-tutar">{formatMoney(selectedAmount)}</td>
                              <td data-ad="Tarih">{formatDateTr(r.c.issueDate)}</td>
                              <td className="k-islem">
                                <button className="btn btn-secondary" type="button" onClick={() => setEditingPayment({ collection: r.c, key: r.key })}>
                                  Düzenle
                                </button>
                              </td>
                            </tr>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>

        </>
      )}

      <CashReceiptPickerModal
        open={cashReceiptModalOpen}
        loading={cashReceiptModalLoading}
        date={cashReceiptModalDate}
        receipts={cashReceiptModalReceipts}
        selectedIds={cashReceiptModalSelectedIds}
        onClose={() => setCashReceiptModalOpen(false)}
        onDateChange={setCashReceiptModalDate}
        onSelectedIdsChange={setCashReceiptModalSelectedIds}
        onConfirm={() => {
          const picked = cashReceiptModalReceipts.filter((r) => cashReceiptModalSelectedIds.includes(r.receiptId))
          setSelectedCashReceipts((prev) => {
            const byId = new Map(prev.map((x) => [x.receiptId, x] as const))
            for (const r of picked) byId.set(r.receiptId, r)
            const next = Array.from(byId.values())
            setBanknoteCounts(sumBanknoteCountsFromReceipts(next))
            return next
          })
          setCashReceiptModalOpen(false)
        }}
      />

      <Modal title={editingInvoice ? `Fatura Tip Dağılımı - ${editingInvoice.code}` : ''} open={!!editingInvoice} onClose={() => setEditingInvoice(null)} size="large">
        {editingInvoice ? (
          <AllocationEditor
            title="Fatura"
            total={invoiceTotalAmount(editingInvoice)}
            allocations={getInvoiceAllocations(editingInvoice, invoiceAllocations)}
            onChange={(next) => updateInvoiceAllocations(editingInvoice.code, next)}
          />
        ) : null}
      </Modal>

      <Modal title={editingPayment ? `Tahsilat Tip Dağılımı - ${editingPayment.collection.invoiceCode ?? ''}` : ''} open={!!editingPayment} onClose={() => setEditingPayment(null)} size="large">
        {editingPayment ? (
          <AllocationEditor
            title="Tahsilat"
            total={editingPayment.collection.amount ?? 0}
            allocations={getPaymentAllocations(editingPayment.key, editingPayment.collection, paymentAllocations)}
            onChange={(next) => updatePaymentAllocations(editingPayment.key, next)}
          />
        ) : null}
      </Modal>

      <Modal title={mutabakatArchiveModalTitle} open={mutabakatArchiveModalOpen} onClose={() => setMutabakatArchiveModalOpen(false)} size="wide">
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 10 }}>
          <button
            className="btn btn-secondary"
            type="button"
            onClick={() => {
              if (!selectedDataset.date || !selectedDataset.depot || !selectedPosition) return
              const safeTitle = mutabakatArchiveModalTitle || 'mutabakat-arsiv'
              const base = `${selectedDataset.date}_${selectedDataset.depot}_${selectedPosition}_${safeTitle}`.replaceAll(' ', '_').replaceAll(':', '-')
              downloadTextFile({ fileName: `${base}.json`, text: mutabakatArchiveModalText })
            }}
            disabled={!mutabakatArchiveModalText || mutabakatArchiveModalText === 'Yükleniyor...'}
          >
            JSON İndir
          </button>
        </div>
        <pre style={{ margin: 0, maxHeight: '65vh', overflow: 'auto', whiteSpace: 'pre-wrap' }}>{mutabakatArchiveModalText}</pre>
      </Modal>

      <Modal title="Kullanım Kılavuzu" open={helpOpen} onClose={() => setHelpOpen(false)} size="wide">
        <div className="help-modal">
          <div className="help-tabs">
            <button className={`help-tab ${helpTab === 'genel' ? 'active' : ''}`} type="button" onClick={() => setHelpTab('genel')}>
              Genel
            </button>
            <button className={`help-tab ${helpTab === 'mutabakat' ? 'active' : ''}`} type="button" onClick={() => setHelpTab('mutabakat')}>
              Mutabakat
            </button>
            <button className={`help-tab ${helpTab === 'nakit' ? 'active' : ''}`} type="button" onClick={() => setHelpTab('nakit')}>
              Nakit / Sayım
            </button>
            <button className={`help-tab ${helpTab === 'rapor' ? 'active' : ''}`} type="button" onClick={() => setHelpTab('rapor')}>
              Rapor
            </button>
            <button className={`help-tab ${helpTab === 'yonetim' ? 'active' : ''}`} type="button" onClick={() => setHelpTab('yonetim')}>
              Yönetim
            </button>
            <button className={`help-tab ${helpTab === 'kisayollar' ? 'active' : ''}`} type="button" onClick={() => setHelpTab('kisayollar')}>
              Kısayollar
            </button>
          </div>

          <div className="help-body">
            {helpTab === 'genel' ? (
              <div className="help-section">
                <div className="help-title">Genel Kullanım</div>
                <div className="help-text">Sol menüden ekranlar arasında geçiş yapın. Ekran başlığında, bulunduğunuz ekranın amacı ve hızlı aksiyonlar yer alır.</div>
                <div className="help-grid">
                  <div className="help-card">
                    <div className="help-card-title">Tarih & Depo</div>
                    <div className="help-card-text">Pozisyon hesabı ve raporlarda önce tarih ve depo seçimi yapılır. Seçimler üstte görünür.</div>
                  </div>
                  <div className="help-card">
                    <div className="help-card-title">Bildirimler</div>
                    <div className="help-card-text">Sağ altta çıkan bildirimler, önemli durumları gösterir. Hata alırsanız mesajı kopyalayıp iletebilirsiniz.</div>
                  </div>
                  <div className="help-card">
                    <div className="help-card-title">Kullanılmış Sayımlar</div>
                    <div className="help-card-text">Başka mutabakatlarda kullanılan sayım fişleri otomatik filtrelenir, tekrar seçilemez.</div>
                  </div>
                </div>
                <div className="help-title" style={{ marginTop: 12 }}>
                  Sorun Giderme
                </div>
                <ul className="help-list">
                  <li>PDF açılmıyorsa popup engeli olabilir. Tarayıcıda siteye popup izni verin.</li>
                  <li>Liste boşsa önce tarih/depo seçin veya “Yenile” ile tekrar yükleyin.</li>
                  <li>Sayım fişi görünmüyorsa başka mutabakatla eşleşmiş olabilir.</li>
                </ul>
              </div>
            ) : null}

            {helpTab === 'mutabakat' ? (
              <div className="help-section">
                <div className="help-title">Mutabakat Akışı</div>
                <ol className="help-list">
                  <li>
                    <strong>1) Nakit:</strong> “Sayım Fişi Ekle” ile fiş seçin (birden fazla seçilebilir). Banknotlar otomatik toplanır. Elle girerken Enter bir alttaki banknota geçer, Shift+Enter bir üste döner.
                  </li>
                  <li>
                    <strong>2) Banka:</strong> "Bankaya Yatan" seçilince temsilcinin adı bütün bankalarda aranır. Bulunamazsa banka seçip hareketlerden işaretleyin.
                  </li>
                  <li>
                    <strong>3) Dekontlar:</strong> Bu hesaba ait dekontları işaretleyin; birden çok seçilebilir. Bankada görünmeyeni elle ekleyin.
                  </li>
                  <li>
                    <strong>4) Düzeltmeler:</strong> Gerekli düzeltmeleri ekleyin ve “Tamamla” ile mutabakatı bitirin.
                  </li>
                  <li>
                    <strong>5) Onay:</strong> Temsilci kendi hesabını girdiyse onaya gönderir. Admin ya da Planlama/Muhasebe Özet adımında "Onayla ve kapat" der ya da nedenini yazıp geri gönderir. Onaylanmayan hesap Netsis'e aktarılamaz.
                  </li>
                </ol>
                <div className="help-note">Not: Mutabakat tamamlandıktan sonra sayım fişleri başka hesaplarda listelenmez.</div>
              </div>
            ) : null}

            {helpTab === 'nakit' ? (
              <div className="help-section">
                <div className="help-title">Nakit / Sayım Fişi Seçimi</div>
                <ul className="help-list">
                  <li>“Sayım Fişi Ekle” penceresinde önce tarih seçin, yalnızca o tarihteki fişler listelenir.</li>
                  <li>Fişleri satır başındaki kutucuk ile seçin; seçili fiş adedi ve toplam tutar üstte görünür.</li>
                  <li>“Sırala” seçeneği işlem zamanını (tarih+saat) dikkate alır.</li>
                  <li>İşlem zamanı GG/AA/YYYY SS:DD:SN formatında gösterilir.</li>
                </ul>
              </div>
            ) : null}

            {helpTab === 'rapor' ? (
              <div className="help-section">
                <div className="help-title">Gün Sonu Raporu</div>
                <ul className="help-list">
                  <li>Satış, iskonto ve ödeme şekli günün bütün faturalarından gelir; iptal faturalar toplama girmez, ayrıca yazılır.</li>
                  <li>Ödeme tipini hesap kapatırken değiştirdiyseniz rapor yeni tipi kullanır.</li>
                  <li>Hesap rakamları yalnızca kapanan pozisyonları içerir. Açık pozisyon varsa raporun başında "Geçici rapor" yazar.</li>
                  <li>"Yazdır / PDF" ile A4 çıktı alın; pencerede hedef olarak "PDF olarak kaydet" seçilebilir.</li>
                </ul>
              </div>
            ) : null}

            {helpTab === 'yonetim' ? (
              <div className="help-section">
                <div className="help-title">Yönetim</div>
                <ul className="help-list">
                  <li>Kullanıcılar, ayarlar, yedekler ve veri silme sol menüdeki Yönetim ekranındadır; yalnızca Admin görür.</li>
                  <li>Netsis veritabanı değişince (örneğin yeni yılda) adını Yönetim &gt; Veritabanı bölümüne yazıp bağlantıyı deneyin.</li>
                  <li>Yönetim &gt; Yedekler bölümünde uygulama verisinin yedeğini alabilir, gerekirse o yedeğe dönebilirsiniz. Büyük bir silmeden önce yedek alın.</li>
                  <li>Silme işlemleri geri alınamaz; doğru tarih/depo/dosya seçtiğinizden emin olun.</li>
                  <li>Kasa sayım cihazları depo depo Yönetim &gt; Hesap kapatma bölümünde tanımlanır.</li>
                </ul>
              </div>
            ) : null}

            {helpTab === 'kisayollar' ? (
              <div className="help-section">
                <div className="help-title">Klavye Kısayolları</div>
                <ul className="help-list">
                  <li>
                    <span className="kbd">Esc</span> Açık modal/pencereyi kapatır
                  </li>
                  <li>
                    <span className="kbd">Ctrl</span>+<span className="kbd">F</span> Sayım fişi penceresinde arama alanına odaklar
                  </li>
                  <li>
                    <span className="kbd">Ctrl</span>+<span className="kbd">S</span> Özet ekranında kaydetmeye çalışır
                  </li>
                </ul>
              </div>
            ) : null}
          </div>
        </div>
      </Modal>
          </div>
        </main>
      </div>
    </div>
    </>
  )
}
