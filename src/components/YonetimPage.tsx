import { useEffect, useState } from 'react'
import { logUiEvent, type ImportFileRow } from '../data/api'
import { HesapAyarlari } from './HesapAyarlari'
import { NetsisAyarlar, type NetsisBolumu } from './NetsisAyarlar'
import { VeriSilme } from './VeriSilme'
import { Yedekler } from './Yedekler'
import { Kullanicilar } from './Kullanicilar'

export type YonetimBolumu = 'kullanicilar' | 'hesap' | NetsisBolumu | 'yedek' | 'silme'
export type Bildir = (tur: 'success' | 'error', mesaj: string) => void

const GRUPLAR: Array<{ ad: string; bolumler: Array<[YonetimBolumu, string]> }> = [
  { ad: 'Genel', bolumler: [['kullanicilar', 'Kullanıcılar'], ['hesap', 'Hesap kapatma']] },
  { ad: 'Netsis aktarımı', bolumler: [['netsis-veritabani', 'Veritabanı'], ['netsis-depolar', 'Depolar'], ['netsis-odeme', 'Ödeme kodları'], ['netsis-dogrula', 'Kayıt doğrulama']] },
  { ad: 'Bakım', bolumler: [['yedek', 'Yedekler'], ['silme', 'Veri silme']] },
]
const netsisMi = (b: YonetimBolumu): b is NetsisBolumu => b.startsWith('netsis-')

/** Yönetim ekranı: kullanıcılar, ayarlar, yedekler ve veri silme. */
export function YonetimPage(props: {
  userName: string
  bolum: YonetimBolumu
  onBolum: (b: YonetimBolumu) => void
  tarih: string
  depo: string
  dosyalar: ImportFileRow[]
  onDosyalar: (l: ImportFileRow[]) => void
  farkLimiti: number
  onFarkLimiti: (n: number) => void
}) {
  const { bolum, userName } = props
  const [bildirim, setBildirim] = useState<{ tur: 'success' | 'error'; mesaj: string } | null>(null)
  const [netsisDurumu, setNetsisDurumu] = useState<'' | 'kaydedilmedi' | 'eksik'>('')
  // Netsis bölümleri ilk açıldıklarında yüklenir; bölüm değişince yazılanlar kaybolmasın diye açık kalır.
  const [netsisAcildi, setNetsisAcildi] = useState(netsisMi(bolum))
  const bildir: Bildir = (tur, mesaj) => {
    setBildirim({ tur, mesaj })
    logUiEvent({ userName, type: tur, message: mesaj, context: { page: 'admin' } }).catch(() => {})
  }
  useEffect(() => {
    if (bildirim?.tur !== 'success') return
    const z = window.setTimeout(() => setBildirim(null), 5000)
    return () => window.clearTimeout(z)
  }, [bildirim])

  return (
    <div className="yonetim">
      <nav className="yonetim-menu" aria-label="Yönetim bölümleri">
        {GRUPLAR.map((g) => (
          <div key={g.ad} role="group" aria-label={g.ad}>
            <h2>{g.ad}</h2>
            {g.bolumler.map(([k, ad]) => (
              <button
                key={k}
                type="button"
                aria-current={bolum === k ? 'page' : undefined}
                onClick={() => {
                  if (netsisMi(k)) setNetsisAcildi(true)
                  props.onBolum(k)
                }}
              >
                {ad}
              </button>
            ))}
            {g.bolumler.some(([k]) => netsisMi(k)) && netsisDurumu ? <em>{netsisDurumu === 'eksik' ? 'Eksik alan var' : 'Kaydedilmedi'}</em> : null}
          </div>
        ))}
      </nav>
      <div className="yonetim-icerik">
        {bildirim ? (
          <div className={`netsis-bildirim ${bildirim.tur === 'error' ? 'sorun' : 'tamam'}`} role={bildirim.tur === 'error' ? 'alert' : 'status'}>{bildirim.mesaj}</div>
        ) : null}
        {bolum === 'kullanicilar' ? <Kullanicilar userName={userName} bildir={bildir} /> : null}
        {bolum === 'hesap' ? <HesapAyarlari userName={userName} dosyalar={props.dosyalar} farkLimiti={props.farkLimiti} onFarkLimiti={props.onFarkLimiti} bildir={bildir} /> : null}
        {bolum === 'yedek' ? <Yedekler bildir={bildir} /> : null}
        {bolum === 'silme' ? <VeriSilme userName={userName} dosyalar={props.dosyalar} tarih={props.tarih} depo={props.depo} onDosyalar={props.onDosyalar} bildir={bildir} /> : null}
        {netsisAcildi ? (
          <div hidden={!netsisMi(bolum)}>
            <NetsisAyarlar bolum={netsisMi(bolum) ? bolum : 'netsis-veritabani'} tarih={props.tarih} depo={props.depo} onDurum={setNetsisDurumu} />
          </div>
        ) : null}
      </div>
    </div>
  )
}
