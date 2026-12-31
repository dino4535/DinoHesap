// Ekran durumu <-> adres çubuğu eşlemesi.
//
// Örnek: /mutabakat?tarih=2026-04-20&depo=2K&pozisyon=P01

export type AppPage = 'main' | 'mutabakat' | 'bayi-havale-match' | 'position-representative' | 'end-of-day-report' | 'user-admin' | 'netsis' | 'nakit' | 'iptal' | 'fatura-kontrol' | 'fatura-eslestirme'

export interface NavState {
  page: AppPage
  date: string
  depot: string
  position: string | null
}

const PAGE_TO_PATH: Record<AppPage, string> = {
  main: '/pozisyonlar',
  mutabakat: '/mutabakat',
  'end-of-day-report': '/gun-sonu',
  'bayi-havale-match': '/bayi-havale',
  'position-representative': '/temsilci',
  'user-admin': '/kullanicilar',
  netsis: '/netsis',
  nakit: '/nakit',
  iptal: '/iptal-faturalar',
  'fatura-kontrol': '/fatura-kontrol',
  'fatura-eslestirme': '/fatura-eslestirme',
}

const PATH_TO_PAGE = new Map<string, AppPage>(Object.entries(PAGE_TO_PATH).map(([page, path]) => [path, page as AppPage]))

// Bu ekranlar pozisyon seçimine bağlı değildir; adreste pozisyon taşınmaz.
const PAGES_WITHOUT_POSITION = new Set<AppPage>(['end-of-day-report', 'user-admin', 'position-representative', 'netsis', 'nakit', 'iptal', 'fatura-kontrol', 'fatura-eslestirme'])

export function parseLocation(loc: { pathname: string; search: string }): NavState {
  const path = loc.pathname.replace(/\/+$/, '') || '/'
  const page = PATH_TO_PAGE.get(path.toLowerCase()) ?? 'main'
  const q = new URLSearchParams(loc.search)
  const date = (q.get('tarih') ?? '').trim()
  const depot = (q.get('depo') ?? '').trim()
  const position = PAGES_WITHOUT_POSITION.has(page) ? null : (q.get('pozisyon') ?? '').trim() || null
  return {
    page,
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '',
    depot,
    position,
  }
}

export function buildUrl(s: NavState): string {
  const q = new URLSearchParams()
  if (s.date) q.set('tarih', s.date)
  if (s.date && s.depot) q.set('depo', s.depot)
  if (s.position && !PAGES_WITHOUT_POSITION.has(s.page)) q.set('pozisyon', s.position)
  const qs = q.toString()
  return PAGE_TO_PATH[s.page] + (qs ? `?${qs}` : '')
}

/**
 * Ekran ya da pozisyon değiştiyse yeni geçmiş kaydı açılır (geri tuşu çalışsın diye);
 * yalnızca tarih/depo değiştiyse mevcut kayıt güncellenir.
 */
export function historyModeFor(prev: NavState, next: NavState): 'push' | 'replace' {
  return prev.page !== next.page || (prev.position ?? null) !== (next.position ?? null) ? 'push' : 'replace'
}
