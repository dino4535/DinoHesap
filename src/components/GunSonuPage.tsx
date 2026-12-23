import { useEffect, useMemo, useState } from 'react'
import { fetchEndOfDayReport, type EndOfDayAllocationChangeRow, type EndOfDayReport, type ImportFileRow } from '../data/api'
import { depotLabel } from '../domain/depo'
import { formatDateTimeTr, formatDateTr, formatMoney } from '../domain/format'
import { gunSonuOzeti, type GunSonuOzeti, type OdemeDagilimi } from '../domain/gunSonu'
import { paymentTypeLabel, type PaymentType } from '../domain/paymentTypes'

const ODEME: Array<{ k: keyof OdemeDagilimi; ad: string }> = [
  { k: 'nakit', ad: 'Nakit satış' },
  { k: 'havale', ad: 'Havale satış' },
  { k: 'vadeli', ad: 'Vadeli satış' },
  { k: 'kart', ad: 'Kartlı satış' },
]
const DUZELTME: Record<string, string> = { ACIK: 'Temsilci açığı', FAZLA: 'Temsilci fazlası', GELMEYEN_HAVALE_NAKIT: 'Gelmeyen havale, nakit', HATALI_TAHSILAT: 'Hatalı tahsilat', DIGER: 'Diğer' }
const KUPURLER = ['200', '100', '50', '20', '10', '5', '1'] as const

const adet = (n: number) => new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 }).format(n)
const yuzde = (n: number, toplam: number) => (toplam > 0 ? `%${new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format((n * 100) / toplam)}` : '-')
const uzunTarih = (d: string) => new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))
const para = (n: number) => (n ? formatMoney(n) : '-')
function dagilimMetni(json?: string) {
  try {
    const l = JSON.parse(json ?? '') as Array<{ type: PaymentType; amount: number }>
    return l.filter((x) => Number(x.amount) > 0).map((x) => `${paymentTypeLabel(x.type) ?? x.type} ${formatMoney(Number(x.amount))}`).join(', ') || '-'
  } catch {
    return '-'
  }
}

/** Gün sonu raporu: seçilen gün ve deponun satışı, tahsilatı ve kapanan hesapları. */
export function GunSonuPage(props: { userName: string; tarih: string; depo: string; dosyalar: ImportFileRow[] }) {
  const { userName, dosyalar } = props
  const [tarih, setTarih] = useState(props.tarih)
  const [secilenDepo, setDepo] = useState(props.depo)
  const [veri, setVeri] = useState<{ anahtar: string; rapor: EndOfDayReport; zaman: string } | null>(null)
  const [hata, setHata] = useState('')
  const [mesgul, setMesgul] = useState(false)
  const [yenile, setYenile] = useState(0)

  const tarihler = useMemo(() => Array.from(new Set(dosyalar.map((f) => (f.fileDate ?? '').trim()).filter(Boolean))).sort().reverse(), [dosyalar])
  const depolar = useMemo(
    () => Array.from(new Set(dosyalar.filter((f) => (f.fileDate ?? '').trim() === tarih).map((f) => (f.depotCode ?? '').trim()).filter(Boolean))).sort((a, b) => depotLabel(a).localeCompare(depotLabel(b), 'tr')),
    [dosyalar, tarih],
  )
  const depo = depolar.includes(secilenDepo) ? secilenDepo : (depolar[0] ?? '')
  const anahtar = tarih && depo ? `${tarih}|${depo}` : ''

  useEffect(() => {
    if (!anahtar) return
    let gecerli = true
    const oku = async () => {
      if (document.hidden) return
      setMesgul(true)
      const r = await fetchEndOfDayReport({ userName, date: tarih, depot: depo }).catch((e: unknown) => ({ ok: false, report: undefined, message: e instanceof Error ? e.message : '' }))
      if (!gecerli) return
      setMesgul(false)
      if (r.ok && r.report) {
        setVeri({ anahtar, rapor: r.report, zaman: new Date().toISOString() })
        setHata('')
      } else setHata(r.message || 'Gün sonu raporu alınamadı')
    }
    void oku()
    const z = window.setInterval(() => void oku(), 60_000)
    return () => {
      gecerli = false
      window.clearInterval(z)
    }
  }, [anahtar, tarih, depo, userName, yenile])

  const goster = veri?.anahtar === anahtar ? veri : null
  const ozet = useMemo(() => (goster ? gunSonuOzeti(goster.rapor.satis) : null), [goster])

  const yazdir = () => {
    // Kaydedilen PDF'in adı pencere başlığından gelir.
    const eski = document.title
    document.title = `Gun-Sonu-Raporu-${tarih}-${depotLabel(depo)}`
    window.addEventListener('afterprint', () => (document.title = eski), { once: true })
    window.print()
  }

  return (
    <div className="gunsonu">
      <div className="netsis-ust gunsonu-secim">
        <div className="netsis-alan">
          <label htmlFor="raporTarih">Tarih</label>
          <select id="raporTarih" value={tarih} onChange={(e) => setTarih(e.target.value)}>
            <option value="">Seçiniz</option>
            {tarihler.map((d) => <option key={d} value={d}>{formatDateTr(d)}</option>)}
          </select>
        </div>
        <div className="netsis-alan">
          <label htmlFor="raporDepo">Depo</label>
          <select id="raporDepo" value={depo} onChange={(e) => setDepo(e.target.value)} disabled={depolar.length === 0}>
            {depolar.length === 0 ? <option value="">Seçiniz</option> : null}
            {depolar.map((d) => <option key={d} value={d}>{depotLabel(d)}</option>)}
          </select>
        </div>
        <div className="netsis-ust-islem">
          <button className="btn btn-secondary" type="button" disabled={!anahtar || mesgul} onClick={() => setYenile((x) => x + 1)}>{mesgul ? 'Yenileniyor…' : 'Yenile'}</button>
          <button className="btn btn-primary" type="button" disabled={!goster} onClick={yazdir}>Yazdır / PDF</button>
        </div>
      </div>
      {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : null}
      {!anahtar ? (
        <p className="netsis-bos">Rapor için tarih seçin.</p>
      ) : goster && ozet ? (
        <Rapor rapor={goster.rapor} ozet={ozet} hazirlayan={userName} zaman={goster.zaman} />
      ) : hata ? null : (
        <p className="netsis-bos">Rapor hazırlanıyor…</p>
      )}
    </div>
  )
}

function Rapor(props: { rapor: EndOfDayReport; ozet: GunSonuOzeti; hazirlayan: string; zaman: string }) {
  const { rapor: r, ozet: o } = props
  const t = o.toplam
  const odemeler = ODEME.filter((x) => x.k !== 'kart' || t.odeme.kart > 0)
  const temsilci = new Map(o.pozisyonlar.map((p) => [p.kod, p.temsilci]))
  const sayimlar = r.cashByPosition.filter((x) => x.totalCash > 0)
  const sayilan = r.cashOverall.reduce((a, x) => a + (Number(x.amount) || 0), 0)
  const urunToplam = o.urunler.reduce((a, u) => a + u.tutar, 0)
  const degisiklikler = [...r.invoiceAllocationChanges.map((x) => ({ ...x, tur: 'Fatura' })), ...r.paymentAllocationChanges.map((x) => ({ ...x, tur: 'Tahsilat' }))]
  const nakitToplam = Math.round((t.odeme.nakit + t.tahsilat.nakit) * 100) / 100
  return (
    <article className="rapor">
      <header>
        <div>
          <h1>Gün Sonu Raporu</h1>
          <p>{depotLabel(r.depotCode)} deposu, {uzunTarih(r.date)}</p>
        </div>
        <dl>
          <dt>Hazırlayan</dt><dd>{props.hazirlayan}</dd>
          <dt>Rapor zamanı</dt><dd>{formatDateTimeTr(props.zaman)}</dd>
          <dt>Hesaplar</dt><dd>{o.hesap.kapanan} / {o.pozisyonlar.length} pozisyon kapandı</dd>
        </dl>
      </header>
      {o.acik.length > 0 ? (
        <p className="rapor-gecici">Geçici rapor: {o.acik.length > 6 ? `${o.acik.length} pozisyonun` : `${o.acik.join(', ')}`} hesabı kapanmadı. Hesap rakamları yalnızca kapananları içerir, satış rakamları günün tamamıdır.</p>
      ) : null}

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
          <div><dt>Satış miktarı</dt><dd>{adet(t.miktar)} adet</dd></div>
          <div><dt>Fatura</dt><dd>{adet(t.fatura)}</dd></div>
          <div><dt>Müşteri</dt><dd>{adet(t.musteri)}</dd></div>
          <div><dt>Fatura ortalaması</dt><dd>{t.fatura ? formatMoney(t.net / t.fatura) : '-'}</dd></div>
          <div><dt>İskontolu fatura</dt><dd>{adet(t.iskontoluFatura)}</dd></div>
          <div><dt>İptal fatura</dt><dd>{t.iptal ? `${adet(t.iptal)} (${formatMoney(t.iptalTutari)})` : '0'}</dd></div>
        </dl>
      </section>

      <div className="rapor-ucluk">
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
        <section>
          <h2>Tahsilat</h2>
          <table>
            <tbody>
              <tr><th scope="row">Nakit tahsilat</th><td>{formatMoney(t.tahsilat.nakit)}</td></tr>
              <tr><th scope="row">Havale ve banka tahsilatı</th><td>{formatMoney(t.tahsilat.banka)}</td></tr>
            </tbody>
            <tfoot><tr><th scope="row">Toplam ({adet(t.tahsilat.adet)} kayıt)</th><td>{formatMoney(t.tahsilat.nakit + t.tahsilat.banka)}</td></tr></tfoot>
          </table>
          <p>Nakit satışla birlikte günün nakdi {formatMoney(nakitToplam)}.</p>
        </section>
        <section>
          <h2>Kapanan hesaplar</h2>
          <table>
            <tbody>
              <tr><th scope="row">Torba</th><td>{formatMoney(o.hesap.torba)}</td></tr>
              <tr><th scope="row">Teslim edilen</th><td>{formatMoney(o.hesap.girilen)}</td></tr>
              <tr className="alt"><th scope="row">Bankaya yatan</th><td>{formatMoney(o.hesap.banka)}</td></tr>
              <tr><th scope="row">Düzeltmeler</th><td>{formatMoney(o.hesap.duzeltme)}</td></tr>
            </tbody>
            <tfoot><tr className={Math.abs(o.hesap.fark) >= 0.01 ? 'fark' : ''}><th scope="row">Fark</th><td>{formatMoney(o.hesap.fark)}</td></tr></tfoot>
          </table>
        </section>
      </div>

      <section>
        <h2>Pozisyonlar</h2>
        <div className="rapor-tablo">
          <table>
            <thead>
              <tr><th>Pozisyon</th><th className="metin">Temsilci</th><th>Fatura</th><th>Miktar</th><th>İskonto</th><th>Net satış</th>{odemeler.map((x) => <th key={x.k}>{x.ad.replace(' satış', '')}</th>)}<th>Nakit tahsilat</th><th>Torba</th><th>Fark</th></tr>
            </thead>
            <tbody>
              {o.pozisyonlar.map((p) => (
                <tr key={p.kod}>
                  <th scope="row">{p.kod}</th>
                  <td className="metin">{p.temsilci || '-'}</td>
                  <td>{adet(p.fatura)}</td>
                  <td>{adet(p.miktar)}</td>
                  <td>{para(p.iskonto)}</td>
                  <td>{formatMoney(p.net)}</td>
                  {odemeler.map((x) => <td key={x.k}>{para(p.odeme[x.k])}</td>)}
                  <td>{para(p.tahsilat.nakit)}</td>
                  {p.hesap ? <><td>{formatMoney(p.hesap.torba)}</td><td className={Math.abs(p.hesap.fark) >= 0.01 ? 'fark' : ''}>{para(p.hesap.fark)}</td></> : <td colSpan={2} className="acik">Kapanmadı</td>}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={2}>Toplam</th>
                <td>{adet(t.fatura)}</td>
                <td>{adet(t.miktar)}</td>
                <td>{para(t.iskonto)}</td>
                <td>{formatMoney(t.net)}</td>
                {odemeler.map((x) => <td key={x.k}>{para(t.odeme[x.k])}</td>)}
                <td>{para(t.tahsilat.nakit)}</td>
                <td>{formatMoney(o.hesap.torba)}</td>
                <td>{para(o.hesap.fark)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section>
        <h2>Ürünler</h2>
        <div className="rapor-tablo">
          <table>
            <thead><tr><th>Ürün</th><th>Miktar</th><th>Tutar</th><th>Satıştaki payı</th></tr></thead>
            <tbody>
              {o.urunler.map((u) => (
                <tr key={u.kod}><th scope="row">{u.ad || u.kod}</th><td>{adet(u.miktar)}</td><td>{formatMoney(u.tutar)}</td><td>{yuzde(u.tutar, urunToplam)}</td></tr>
              ))}
            </tbody>
            <tfoot><tr><th scope="row">{o.urunler.length} ürün</th><td>{adet(o.urunler.reduce((a, u) => a + u.miktar, 0))}</td><td>{formatMoney(urunToplam)}</td><td></td></tr></tfoot>
          </table>
        </div>
      </section>

      <section>
        <h2>Bankaya yatanlar</h2>
        {r.bankTotals.length === 0 ? <p>Kapanan hesaplarda bankaya yatan tutar yok.</p> : (
          <div className="rapor-tablo dar">
            <table>
              <thead><tr><th>Banka</th><th>Hesap sayısı</th><th>Tutar</th></tr></thead>
              <tbody>{r.bankTotals.map((b) => <tr key={b.bankName}><th scope="row">{b.bankName}</th><td>{b.recordCount}</td><td>{formatMoney(b.totalAmount)}</td></tr>)}</tbody>
              <tfoot><tr><th scope="row" colSpan={2}>Toplam</th><td>{formatMoney(r.totalBankDeposit)}</td></tr></tfoot>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2>Sayılan nakit</h2>
        {sayimlar.length === 0 ? <p>Kapanan hesaplarda banknot sayımı yok.</p> : (
          <div className="rapor-tablo">
            <table>
              <thead><tr><th>Pozisyon</th><th className="metin">Temsilci</th>{KUPURLER.map((k) => <th key={k}>{k === '1' ? 'Bozuk para' : `${k} TL`}</th>)}<th>Toplam</th></tr></thead>
              <tbody>
                {sayimlar.map((x) => (
                  <tr key={x.positionCode}>
                    <th scope="row">{x.positionCode}</th>
                    <td className="metin">{temsilci.get(x.positionCode) || '-'}</td>
                    {KUPURLER.map((k) => <td key={k}>{k === '1' ? para(x.denominationTotals[k] ?? 0) : adet(Math.round((x.denominationTotals[k] ?? 0) / Number(k))).replace(/^0$/, '-')}</td>)}
                    <td>{formatMoney(x.totalCash)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={2}>Tutar</th>
                  {KUPURLER.map((k) => <td key={k}>{para(r.cashOverall.find((x) => x.denomination === k)?.amount ?? 0)}</td>)}
                  <td>{formatMoney(sayilan)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2>Hesap düzeltmeleri</h2>
        {r.adjustments.length === 0 ? <p>Kapanan hesaplarda düzeltme yok.</p> : (
          <div className="rapor-tablo">
            <table>
              <thead><tr><th>Pozisyon</th><th className="metin">Temsilci</th><th className="metin">Düzeltme</th><th className="metin">Cari</th><th className="metin">Açıklama</th><th className="metin">Kaydeden</th><th>Tutar</th></tr></thead>
              <tbody>
                {r.adjustments.map((x, i) => (
                  <tr key={i}><th scope="row">{x.positionCode}</th><td className="metin">{temsilci.get(x.positionCode) || '-'}</td><td className="metin">{DUZELTME[x.type] ?? x.type}</td><td className="metin">{x.cari || '-'}</td><td className="metin">{x.description || '-'}</td><td className="metin">{x.updatedBy || '-'}</td><td>{formatMoney(x.amount)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2>Ödeme tipi değişiklikleri</h2>
        {degisiklikler.length === 0 ? <p>Değiştirilen ödeme tipi yok.</p> : <Degisiklikler l={degisiklikler} />}
      </section>

      <footer>
        {['Hazırlayan', 'Kontrol eden', 'Onaylayan'].map((x) => <div key={x}><span>{x}</span><span>Ad soyad, imza</span></div>)}
      </footer>
    </article>
  )
}

function Degisiklikler(props: { l: Array<EndOfDayAllocationChangeRow & { tur: string }> }) {
  return (
    <div className="rapor-tablo">
      <table>
        <thead><tr><th>Pozisyon</th><th className="metin">Kayıt</th><th className="metin">Müşteri</th><th className="metin">Önceki</th><th className="metin">Yeni</th><th className="metin">Değiştiren</th></tr></thead>
        <tbody>
          {props.l.map((x, i) => (
            <tr key={i}>
              <th scope="row">{x.positionCode}</th>
              <td className="metin">{x.tur}<small>{(x.tur === 'Fatura' ? x.invoiceCode : x.paymentKey)?.split('|')[0]}</small></td>
              <td className="metin">{x.customerName}</td>
              <td className="metin">{dagilimMetni(x.fromJson)}</td>
              <td className="metin">{dagilimMetni(x.toJson)}</td>
              <td className="metin">{x.changedBy || '-'}<small>{x.changedAt ? formatDateTimeTr(x.changedAt) : ''}</small></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
