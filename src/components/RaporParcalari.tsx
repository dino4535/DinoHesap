import { useEffect, type ReactNode } from 'react'
import { formatMoney } from '../domain/format'
import type { GunSonuOzeti, SatisToplami } from '../domain/gunSonu'
import { adet, odemeTurleri, yuzde } from '../domain/raporMetni'

/** Uygulamanın üstünde açılan, dikey A4 basılan rapor. Escape kapatır; bekleyen metni doluyken yazdırılamaz. */
export function RaporPenceresi(props: { baslik: string; /** Kaydedilen PDF'in adı */ dosyaAdi: string; /** Her sayfanın sol altına basılır */ altBilgi?: string; bekleyen?: string; arac?: ReactNode; onKapat: () => void; children: ReactNode }) {
  const { onKapat } = props
  useEffect(() => {
    const tus = (e: KeyboardEvent) => e.key === 'Escape' && onKapat()
    document.addEventListener('keydown', tus)
    document.body.classList.add('rapor-acik')
    return () => {
      document.removeEventListener('keydown', tus)
      document.body.classList.remove('rapor-acik')
    }
  }, [onKapat])

  const yazdir = () => {
    const eski = document.title
    document.title = props.dosyaAdi
    window.addEventListener('afterprint', () => (document.title = eski), { once: true })
    window.print()
  }

  return (
    <div className="rapor-penceresi" role="dialog" aria-modal="true" aria-label={props.baslik}>
      {/* Bu pencere dikey basılır; gün sonu raporunun yatay sayfasını ezer. */}
      <style>{`@media print { @page { size: A4 portrait; margin: 11mm 11mm 13mm; @bottom-left { content: ${JSON.stringify(props.altBilgi ?? '')}; font: 7.5pt 'Segoe UI', sans-serif; color: #6b7280; } } }`}</style>
      <div className="rapor-arac">
        <strong>{props.baslik}</strong>
        {props.arac}
        <button className="btn btn-secondary" type="button" onClick={onKapat}>Kapat</button>
        <button className="btn btn-primary" type="button" onClick={yazdir} disabled={!!props.bekleyen}>{props.bekleyen || 'Yazdır / PDF'}</button>
      </div>
      {props.children}
    </div>
  )
}

/** Gün sonu ve pozisyon mutabakat raporlarının ortak bölümleri. */
export function SatisOzeti({ t }: { t: SatisToplami }) {
  return (
    <section className="rapor-satis">
      <h2>Satış</h2>
      <div className="rapor-esitlik">
        <div><span>İskonto öncesi satış</span><b>{formatMoney(t.brut)}</b></div>
        <i aria-hidden="true">−</i>
        <div><span>İskonto</span><b>{formatMoney(t.iskonto)}</b></div>
        <i aria-hidden="true">=</i>
        <div className="net"><span>Net satış</span><b>{formatMoney(t.net)}</b></div>
      </div>
      <dl className="rapor-sayilar">
        <div><dt>Satış miktarı</dt><dd>{adet(t.miktar)} karton</dd></div>
        <div><dt>Fatura</dt><dd>{adet(t.fatura)}</dd></div>
        <div><dt>Müşteri</dt><dd>{adet(t.musteri)}</dd></div>
        <div><dt>Fatura ortalaması</dt><dd>{t.fatura ? formatMoney(t.net / t.fatura) : '-'}</dd></div>
        <div><dt>İskontolu fatura</dt><dd>{adet(t.iskontoluFatura)}</dd></div>
        <div><dt>İptal fatura</dt><dd>{t.iptal ? `${adet(t.iptal)} (${formatMoney(t.iptalTutari)})` : '0'}</dd></div>
      </dl>
    </section>
  )
}

export function OdemeSekli({ t }: { t: SatisToplami }) {
  const odemeler = odemeTurleri(t)
  return (
    <section>
      <h2>Satışın ödeme şekli</h2>
      <div className="rapor-serit" aria-hidden="true">
        {odemeler.filter((x) => t.odeme[x.k] > 0).map((x) => <span key={x.k} className={x.k} style={{ flexGrow: t.odeme[x.k] }} />)}
      </div>
      <table>
        <tbody>
          {odemeler.map((x) => (
            <tr key={x.k}><th scope="row"><i className={x.k} />{x.ad}</th><td>{formatMoney(t.odeme[x.k])}</td><td className="pay">{yuzde(t.odeme[x.k], t.net)}</td></tr>
          ))}
        </tbody>
        <tfoot><tr><th scope="row">Net satış</th><td>{formatMoney(t.net)}</td><td></td></tr></tfoot>
      </table>
    </section>
  )
}

export function TahsilatOzeti({ t }: { t: SatisToplami }) {
  return (
    <section>
      <h2>Tahsilat</h2>
      <table>
        <tbody>
          <tr><th scope="row">Nakit tahsilat</th><td>{formatMoney(t.tahsilat.nakit)}</td></tr>
          <tr><th scope="row">Havale ve banka tahsilatı</th><td>{formatMoney(t.tahsilat.banka)}</td></tr>
        </tbody>
        <tfoot><tr><th scope="row">Toplam ({adet(t.tahsilat.adet)} kayıt)</th><td>{formatMoney(t.tahsilat.nakit + t.tahsilat.banka)}</td></tr></tfoot>
      </table>
      <p>Nakit satışla birlikte günün nakdi {formatMoney(t.odeme.nakit + t.tahsilat.nakit)}.</p>
    </section>
  )
}

export function UrunTablosu({ urunler, miktar }: { urunler: GunSonuOzeti['urunler']; miktar: number }) {
  const toplam = urunler.reduce((a, u) => a + u.tutar, 0)
  return (
    <section>
      <h2>Ürünler</h2>
      <div className="rapor-tablo">
        <table>
          <thead><tr><th>Ürün</th><th>Miktar (karton)</th><th>Tutar</th><th>Satıştaki payı</th></tr></thead>
          <tbody>
            {urunler.map((u) => (
              <tr key={u.kod}><th scope="row">{u.ad || u.kod}</th><td>{adet(u.miktar)}</td><td>{formatMoney(u.tutar)}</td><td>{yuzde(u.tutar, toplam)}</td></tr>
            ))}
          </tbody>
          <tfoot><tr><th scope="row">{urunler.length} ürün</th><td>{adet(miktar)}</td><td>{formatMoney(toplam)}</td><td></td></tr></tfoot>
        </table>
      </div>
    </section>
  )
}
