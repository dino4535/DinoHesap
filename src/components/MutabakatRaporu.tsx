import { useEffect, useState } from 'react'
import type { MutabakatRecord } from '../data/api'
import { dekontToplami } from '../domain/bankaEslesme'
import { depotLabel } from '../domain/depo'
import { formatDateTimeTr, formatMoney } from '../domain/format'
import type { GunSonuOzeti } from '../domain/gunSonu'
import { DUZELTME, adet, uzunTarih } from '../domain/raporMetni'
import { OdemeSekli, RaporPenceresi, SatisOzeti, TahsilatOzeti } from './RaporParcalari'

export type TipDegisikligi = { tur: 'Fatura' | 'Tahsilat'; belge: string; bayiKodu: string; bayi: string; onceki: string; yeni: string }
export type BayiFarklari = { durum: 'hata'; mesaj: string } | { durum: 'tamam'; not: string; uyari: string; satirlar: Array<{ kod: string; ad: string; netsis: number; isms: number; fark: number }> }

const KUPURLER = [200, 100, 50, 20, 10, 5, 1] as const

/** Kapanan pozisyonun raporu; ekranın üstünde açılır, buradan yazdırılır. */
export function MutabakatRaporu(props: { kayit: MutabakatRecord; temsilci: string; ozet: GunSonuOzeti; degisiklikler: TipDegisikligi[]; /** Temsilci girişinde bayi bakiyeleri gösterilmez. */ bayiler: BayiFarklari | null; onYenidenDene: () => void; onKapat: () => void }) {
  const { kayit: k, temsilci, ozet, bayiler, onKapat } = props
  const t = ozet.toplam
  const duzeltmeler = k.adjustments ?? []
  const gelmeyen = duzeltmeler.filter((a) => a.type === 'GELMEYEN_HAVALE_NAKIT').reduce((s, a) => s + Math.abs(Number(a.amount) || 0), 0)
  const duzeltme = duzeltmeler.filter((a) => a.type !== 'GELMEYEN_HAVALE_NAKIT').reduce((s, a) => s + (Number(a.amount) || 0), 0)
  const dekontlar = k.dekontlar ?? []
  const yatan = dekontToplami(dekontlar)
  const banknot = ((k.cashJson ?? {}) as { banknoteCounts?: Record<string, unknown> }).banknoteCounts ?? {}
  const kupurler = KUPURLER.map((d) => ({ d, adet: Number(banknot[String(d)] ?? 0) || 0 })).filter((x) => x.adet > 0)
  const nakit = Math.round((k.enteredAmount - yatan) * 100) / 100
  const kapatan = k.completedBy || k.updatedBy || '-'

  return (
    <RaporPenceresi baslik={`${k.positionCode} mutabakat raporu`} dosyaAdi={`Mutabakat-${k.sourceFileDate}-${k.positionCode}`} tekSayfa onKapat={onKapat}>
      <article className="rapor dikey tek">
        <header>
          <div>
            <h1>Mutabakat Raporu</h1>
            <p>{k.positionCode} pozisyonu, {depotLabel(k.depotCode)} deposu</p>
            <p>{uzunTarih(k.sourceFileDate)}</p>
          </div>
          <dl>
            <dt>Temsilci</dt><dd>{temsilci || '-'}</dd>
            {k.onay ? <><dt>Girişi yapan</dt><dd>{k.onay.isteyen}</dd></> : null}
            <dt>{k.onay ? 'Onaylayan' : 'Hesabı kapatan'}</dt><dd>{kapatan}</dd>
            <dt>Kapanış zamanı</dt><dd>{formatDateTimeTr(k.completedAt || k.updatedAt)}</dd>
          </dl>
        </header>

        <SatisOzeti t={t} />
        <div className="rapor-dortlu">
          <div className="rapor-ikili">
            <OdemeSekli t={t} />
            <TahsilatOzeti t={t} />
          </div>
          <div className="rapor-ikili">
            <section>
              <h2>Torba</h2>
              <table>
                <tbody>
                  <tr><th scope="row">Nakit satış</th><td>{formatMoney(t.odeme.nakit)}</td></tr>
                  <tr><th scope="row">Nakit tahsilat</th><td>{formatMoney(t.tahsilat.nakit)}</td></tr>
                  {gelmeyen ? <tr><th scope="row">Gelmeyen havale, nakit alınan</th><td>{formatMoney(gelmeyen)}</td></tr> : null}
                </tbody>
                <tfoot><tr><th scope="row">Teslim edilmesi gereken</th><td>{formatMoney(k.torbaTutari)}</td></tr></tfoot>
              </table>
            </section>
            <section>
              <h2>Teslim edilen</h2>
              <table>
                <tbody>
                  <tr><th scope="row">Nakit</th><td>{formatMoney(nakit)}</td></tr>
                  <tr><th scope="row">Bankaya yatan</th><td>{formatMoney(yatan)}</td></tr>
                  <tr><th scope="row">Düzeltmeler</th><td>{formatMoney(duzeltme)}</td></tr>
                </tbody>
                <tfoot><tr className={Math.abs(k.diffAmount) >= 0.01 ? 'fark' : ''}><th scope="row">Fark</th><td>{formatMoney(k.diffAmount)}</td></tr></tfoot>
              </table>
            </section>
          </div>
        </div>

        {dekontlar.length > 0 ? (
          <section>
            <h2>Banka dekontları</h2>
            <div className="rapor-tablo">
              <table>
                <thead><tr><th>Banka</th><th className="metin">Dekont no</th><th className="metin">İşlem zamanı</th><th className="metin">Açıklama</th><th>Tutar</th></tr></thead>
                <tbody>
                  {dekontlar.map((d, i) => <tr key={i}><th scope="row">{d.banka}</th><td className="metin">{d.dekontNo || '-'}</td><td className="metin">{d.tarih ? formatDateTimeTr(d.tarih) : '-'}</td><td className="metin">{d.aciklama || 'Elle eklendi'}</td><td>{formatMoney(d.tutar)}</td></tr>)}
                </tbody>
                <tfoot><tr><th scope="row" colSpan={4}>{dekontlar.length} dekont</th><td>{formatMoney(yatan)}</td></tr></tfoot>
              </table>
            </div>
          </section>
        ) : null}

        {kupurler.length > 0 ? (
          <section>
            <h2>Sayılan nakit</h2>
            <div className="rapor-tablo dar">
              <table>
                <thead><tr><th>Banknot</th><th>Adet</th><th>Tutar</th></tr></thead>
                <tbody>{kupurler.map((x) => <tr key={x.d}><th scope="row">{x.d === 1 ? 'Bozuk para' : `${x.d} TL`}</th><td>{x.d === 1 ? '-' : adet(x.adet)}</td><td>{formatMoney(x.d * x.adet)}</td></tr>)}</tbody>
                <tfoot><tr><th scope="row" colSpan={2}>Toplam</th><td>{formatMoney(kupurler.reduce((s, x) => s + x.d * x.adet, 0))}</td></tr></tfoot>
              </table>
            </div>
          </section>
        ) : null}

        <section>
          <h2>Hesap düzeltmeleri</h2>
          {duzeltmeler.length === 0 ? <p>Düzeltme yok.</p> : (
            <div className="rapor-tablo">
              <table>
                <thead><tr><th>Düzeltme</th><th className="metin">Cari</th><th className="metin">Açıklama</th><th>Tutar</th></tr></thead>
                <tbody>{duzeltmeler.map((a) => <tr key={a.id}><th scope="row">{DUZELTME[a.type] ?? a.type}</th><td className="metin">{`${a.cariKod ?? ''} ${a.cariAd ?? ''}`.trim() || '-'}</td><td className="metin">{a.description || '-'}</td><td>{formatMoney(Number(a.amount) || 0)}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </section>

        <section>
          <h2>Ödeme tipi değişiklikleri</h2>
          {props.degisiklikler.length === 0 ? <p>Değiştirilen ödeme tipi yok.</p> : (
            <div className="rapor-tablo">
              <table>
                <thead><tr><th>Kayıt</th><th className="metin">Bayi</th><th className="metin">Önceki</th><th className="metin">Yeni</th></tr></thead>
                <tbody>{props.degisiklikler.map((x, i) => <tr key={i}><td className="metin">{x.tur}<small>{x.belge}</small></td><td className="metin">{x.bayi}<small>{x.bayiKodu}</small></td><td className="metin">{x.onceki}</td><td className="metin">{x.yeni}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </section>

        {bayiler ? <section>
          <h2>Gelmeyen havale bayileri</h2>
          {bayiler.durum === 'hata' ? (
            <p className="rapor-gecici">Bayi bakiyeleri alınamadı, bu bölüm eksik. {bayiler.mesaj} <button className="netsis-baglanti" type="button" onClick={props.onYenidenDene}>Yeniden dene</button></p>
          ) : (
            <>
              {bayiler.uyari ? <p className="rapor-gecici">{bayiler.uyari}</p> : null}
              {bayiler.satirlar.length === 0 ? <p>Netsis bakiyesi ISMS bakiyesinden yüksek olan bayi yok.</p> : (
                <div className="rapor-tablo">
                  <table>
                    <thead><tr><th>Bayi kodu</th><th className="metin">Bayi</th><th>Netsis bakiyesi</th><th>ISMS bakiyesi</th><th>Fark</th></tr></thead>
                    <tbody>{bayiler.satirlar.map((x) => <tr key={x.kod}><th scope="row">{x.kod}</th><td className="metin">{x.ad}</td><td>{formatMoney(x.netsis)}</td><td>{formatMoney(x.isms)}</td><td className="fark">{formatMoney(x.fark)}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
              <p>Yalnızca Netsis bakiyesi ISMS bakiyesinden yüksek olan bayiler gösterilir. {bayiler.not}</p>
            </>
          )}
        </section> : null}

        <footer>
          <div><span>Temsilci</span><span>{temsilci || 'Ad soyad'}, imza</span></div>
          <div><span>{k.onay ? 'Onaylayan' : 'Hesabı kapatan'}</span><span>{kapatan}, imza</span></div>
        </footer>
      </article>
    </RaporPenceresi>
  )
}

/** Rapor açılmadan önce gelmeyen havaleler hesaplanırken gösterilir. */
export function RaporBekleme({ onVazgec }: { onVazgec: () => void }) {
  const [saniye, setSaniye] = useState(0)
  useEffect(() => {
    const saat = setInterval(() => setSaniye((s) => s + 1), 1000)
    const tus = (e: KeyboardEvent) => e.key === 'Escape' && onVazgec()
    document.addEventListener('keydown', tus)
    return () => {
      clearInterval(saat)
      document.removeEventListener('keydown', tus)
    }
  }, [onVazgec])
  return (
    <div className="modal-backdrop">
      <div className="modal rapor-bekleme" role="dialog" aria-modal="true" aria-labelledby="rapor-bekleme-baslik">
        <span className="bayi-match-spinner" aria-hidden="true" />
        <div role="status">
          <h2 id="rapor-bekleme-baslik">Rapor hazırlanıyor</h2>
          <p>Gelmeyen havaleler hesaplanıyor. Netsis, ISMS ve banka hareketleri alınıyor, bitince rapor açılacak.</p>
          {saniye >= 20 ? <p>Banka hareketleri ilk sorguda uzun sürebilir, bekleyin.</p> : null}
        </div>
        <div className="rapor-bekleme-alt">
          <span aria-hidden="true">{saniye} sn</span>
          <button className="btn btn-secondary" type="button" autoFocus onClick={onVazgec}>Vazgeç</button>
        </div>
      </div>
    </div>
  )
}
