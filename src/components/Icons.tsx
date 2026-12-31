import type { ReactNode } from 'react'

// Menü simgeleri: tek renkli, çizgi tabanlı, metin rengini (currentColor) devralır.

type IconProps = { size?: number }

function Svg(props: IconProps & { children: ReactNode }) {
  const size = props.size ?? 18
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {props.children}
    </svg>
  )
}

/** Pozisyon hesabı: torba / kasa */
export function IconPositions(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="3" y="4" width="7" height="7" rx="1" />
      <rect x="14" y="4" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </Svg>
  )
}

/** Mutabakat: terazi */
export function IconReconcile(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 4v16" />
      <path d="M7 20h10" />
      <path d="M5 7h14" />
      <path d="M5 7l-3 6a3 3 0 0 0 6 0z" />
      <path d="M19 7l-3 6a3 3 0 0 0 6 0z" />
    </Svg>
  )
}

/** Gün sonu raporu: belge */
export function IconReport(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" />
      <path d="M14 3v5h5" />
      <path d="M9 17v-3" />
      <path d="M12 17v-6" />
      <path d="M15 17v-2" />
    </Svg>
  )
}

/** Bayi havale eşleme: iki yönlü transfer */
export function IconTransfer(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 8h14" />
      <path d="M15 5l3 3-3 3" />
      <path d="M20 16H6" />
      <path d="M9 13l-3 3 3 3" />
    </Svg>
  )
}

/** Pozisyon - temsilci: kişi */
export function IconPerson(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </Svg>
  )
}

/** Kullanıcılar: ayarlar */
export function IconUsers(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
      <path d="M16 4.5a3.5 3.5 0 0 1 0 7" />
      <path d="M18 14.2a6.5 6.5 0 0 1 3.5 5.8" />
    </Svg>
  )
}

/** Dosya yükleme */
export function IconUpload(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M12 15V4" />
      <path d="M7 9l5-5 5 5" />
      <path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
    </Svg>
  )
}

/** Netsis aktarımı: veritabanına giden ok */
export function IconNetsis(p: IconProps) {
  return (
    <Svg {...p}>
      <ellipse cx="15" cy="6" rx="6" ry="2.5" />
      <path d="M9 6v4M21 6v12c0 1.4-2.7 2.5-6 2.5s-6-1.1-6-2.5v-1" />
      <path d="M3 13.5h9M9.5 11l2.5 2.5L9.5 16" />
    </Svg>
  )
}

/** Nakit takibi: banknot */
export function IconNakit(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.8" />
      <path d="M6 9.5v5M18 9.5v5" />
    </Svg>
  )
}

/** İptal faturalar: üstü çizili belge */
export function IconFaturaKontrol(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M9 13.5l2.2 2.2 4-4.4" />
    </Svg>
  )
}
export function IconFaturaEslestirme(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4 4h7v16H4z" />
      <path d="M13 4h7v16h-7z" />
      <path d="M6.5 9h2M6.5 13h2M15.5 9h2M15.5 13h2" />
    </Svg>
  )
}
export function IconIptal(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M9.5 11.5l5 5M14.5 11.5l-5 5" />
    </Svg>
  )
}
