import { formatMoney } from '../domain/format'
import type { GunSonuOzeti, SatisToplami } from '../domain/gunSonu'
import { adet, odemeTurleri, yuzde } from '../domain/raporMetni'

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
