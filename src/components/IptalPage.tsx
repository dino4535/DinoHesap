import { useEffect, useMemo, useState } from 'react'
import type { ImportFileRow } from '../data/api'
import { iptalExceli, iptalleriGetir, type IptalFatura, type IptalTuru } from '../data/iptal'
import { depotLabel } from '../domain/depo'
import { formatDateTr, formatMoney } from '../domain/format'
import { TUR_ADI, aralikHatasi, turOzeti, varsayilanAralik } from '../domain/iptal'

const SAYFA = 100
const ROZET: Record<IptalTuru, string> = { E_FATURA: 'hazir', E_ARSIV: '', BELIRSIZ: 'uyari' }
const hataMetni = (e: unknown, yoksa: string) => (e instanceof Error && e.message ? e.message : yoksa)
const bugun = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function indir(ad: string, veri: Blob) {
  const url = URL.createObjectURL(veri)
  const a = document.createElement('a')
  a.href = url
  a.download = ad
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

/** İptal edilen faturalar: tarih, depo ve türe göre liste ve Excel dosyası. */
export function IptalPage({ tarih, dosyalar }: { tarih: string; dosyalar: ImportFileRow[] }) {
  // Kullanıcı tarih seçene kadar aralık, uygulamada seçili günü izler.
  const [secilen, setSecilen] = useState<{ bas: string; bit: string } | null>(null)
  const [depo, setDepo] = useState('')
  const [secilenTur, setTur] = useState<IptalTuru | ''>('')
  const [yenile, setYenile] = useState(0)
  const [veri, setVeri] = useState<{ anahtar: string; satirlar: IptalFatura[]; hata: string } | null>(null)
  const [sinir, setSinir] = useState(SAYFA)
  const [indiriliyor, setIndiriliyor] = useState(false)
  const [excelHatasi, setExcelHatasi] = useState('')

  const { bas, bit } = secilen ?? varsayilanAralik(tarih, bugun())
  const uyari = aralikHatasi(bas, bit)
  const anahtar = `${bas}|${bit}|${depo}|${yenile}`

  useEffect(() => {
    if (uyari) return
    let gecerli = true
    const z = window.setTimeout(() => {
      iptalleriGetir({ bas, bit, depo, tur: '' })
        .then((satirlar) => gecerli && setVeri({ anahtar, satirlar, hata: '' }))
        .catch(
          (e: unknown) =>
            gecerli && setVeri({ anahtar, satirlar: [], hata: hataMetni(e, 'İptal faturalar alınamadı') }),
        )
    }, 200)
    return () => {
      gecerli = false
      window.clearTimeout(z)
    }
  }, [anahtar, bas, bit, depo, uyari])

  const depolar = useMemo(
    () =>
      [...new Set(dosyalar.map((f) => (f.depotCode ?? '').trim()).filter(Boolean))].sort((a, b) =>
        depotLabel(a).localeCompare(depotLabel(b), 'tr'),
      ),
    [dosyalar],
  )
  const guncel = !uyari && veri?.anahtar === anahtar ? veri : null
  const liste = guncel && !guncel.hata ? guncel.satirlar : null
  const ozet = useMemo(() => (liste ? turOzeti(liste) : null), [liste])
  // Belirsiz düğmesi, belirsiz fatura kalmayınca seçimiyle birlikte kalkar.
  const tur = secilenTur === 'BELIRSIZ' && ozet?.BELIRSIZ.adet === 0 ? '' : secilenTur
  const satirlar = useMemo(() => (liste ?? []).filter((x) => !tur || x.tur === tur), [liste, tur])
  const toplam = ozet?.[tur || 'HEPSI']
  const turler: Array<IptalTuru | ''> = [
    '',
    'E_FATURA',
    'E_ARSIV',
    ...(tur === 'BELIRSIZ' || ozet?.BELIRSIZ.adet ? (['BELIRSIZ'] as const) : []),
  ]

  const degistir = (is: () => void) => {
    is()
    setSinir(SAYFA)
    setExcelHatasi('')
  }
  const excelAl = async () => {
    setIndiriliyor(true)
    setExcelHatasi('')
    try {
      const d = await iptalExceli({ bas, bit, depo, tur })
      indir(d.ad, d.veri)
    } catch (e) {
      setExcelHatasi(hataMetni(e, 'Excel dosyası alınamadı'))
    } finally {
      setIndiriliyor(false)
    }
  }

  return (
    <div className="netsis iptal">
      <div className="netsis-ust">
        <div className="netsis-alan">
          <label htmlFor="iptalBas">Başlangıç</label>
          <input
            id="iptalBas"
            type="date"
            value={bas}
            onChange={(e) => degistir(() => setSecilen({ bas: e.target.value, bit }))}
          />
        </div>
        <div className="netsis-alan">
          <label htmlFor="iptalBit">Bitiş</label>
          <input
            id="iptalBit"
            type="date"
            value={bit}
            onChange={(e) => degistir(() => setSecilen({ bas, bit: e.target.value }))}
          />
        </div>
        <div className="netsis-alan">
          <label htmlFor="iptalDepo">Depo</label>
          <select id="iptalDepo" value={depo} onChange={(e) => degistir(() => setDepo(e.target.value))}>
            <option value="">Bütün depolar</option>
            {depolar.map((d) => (
              <option key={d} value={d}>
                {depotLabel(d)}
              </option>
            ))}
          </select>
        </div>
        <div className="netsis-secenekler" role="group" aria-label="Fatura türü">
          {turler.map((t) => (
            <button key={t} type="button" aria-pressed={tur === t} onClick={() => degistir(() => setTur(t))}>
              {t ? TUR_ADI[t] : 'Hepsi'}
              {ozet ? <span> {ozet[t || 'HEPSI'].adet}</span> : null}
            </button>
          ))}
        </div>
        <div className="netsis-ust-islem">
          <button
            className="btn btn-primary"
            type="button"
            disabled={satirlar.length === 0 || indiriliyor}
            onClick={() => void excelAl()}
          >
            {indiriliyor ? 'Hazırlanıyor…' : "Excel'e aktar"}
          </button>
        </div>
      </div>

      {uyari ? (
        <div className="netsis-bildirim uyari" role="status">
          {uyari}
        </div>
      ) : null}
      {excelHatasi ? (
        <div className="netsis-bildirim sorun" role="alert">
          {excelHatasi}
        </div>
      ) : null}
      {guncel?.hata ? (
        <div className="netsis-bildirim sorun iptal-hata" role="alert">
          <span>{guncel.hata}</span>
          <button className="btn btn-secondary" type="button" onClick={() => setYenile((n) => n + 1)}>
            Yeniden dene
          </button>
        </div>
      ) : null}
      {!uyari && !guncel ? (
        <p className="netsis-bos" role="status">
          Faturalar alınıyor…
        </p>
      ) : null}
      {liste?.length === 0 ? <p className="netsis-bos">Bu tarihlerde iptal fatura yok.</p> : null}

      {ozet && toplam && liste && liste.length > 0 ? (
        <>
          <div className="netsis-panel">
            <dl className="netsis-rakamlar">
              {(['E_FATURA', 'E_ARSIV', 'BELIRSIZ', 'HEPSI'] as const)
                .filter((t) => t !== 'BELIRSIZ' || ozet.BELIRSIZ.adet > 0)
                .map((t) => (
                  <div key={t}>
                    <dt>{t === 'HEPSI' ? 'Toplam' : TUR_ADI[t]}</dt>
                    <dd>{formatMoney(ozet[t].toplam)}</dd>
                    <dd className="iptal-adet">{ozet[t].adet} fatura</dd>
                  </div>
                ))}
            </dl>
            {ozet.BELIRSIZ.adet > 0 ? (
              <p className="netsis-alt">Belirsiz: fatura numarasından e-Fatura mı e-Arşiv mi olduğu anlaşılamadı.</p>
            ) : null}
          </div>

          <div className="netsis-panel netsis-liste">
            {satirlar.length === 0 ? (
              <p className="netsis-bos">Bu tarihlerde iptal {tur ? TUR_ADI[tur] : 'fatura'} yok.</p>
            ) : (
              <div className="netsis-kaydir">
                <table className="netsis-tablo tel-kart">
                  <thead>
                    <tr>
                      <th>Gün</th>
                      <th>Fatura no</th>
                      <th>Tür</th>
                      <th>Müşteri</th>
                      <th>Vergi no</th>
                      <th>Depo</th>
                      <th>Pozisyon</th>
                      <th className="td-num">Tutar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {satirlar.slice(0, sinir).map((x) => (
                      <tr key={x.kod}>
                        <td className="netsis-no" data-ad="Gün">
                          {formatDateTr(x.tarih)}
                        </td>
                        <td className="netsis-no" data-ad="Fatura no">
                          {x.faturaNo}
                        </td>
                        <td data-ad="Tür">
                          <span className={`netsis-rozet ${ROZET[x.tur]}`}>{TUR_ADI[x.tur]}</span>
                        </td>
                        <td className="k-ad">
                          {x.unvan}
                          <div className="netsis-alt">{x.cariKod}</div>
                        </td>
                        <td className="netsis-no" data-ad="Vergi no">
                          {x.vergiNo || '-'}
                        </td>
                        <td data-ad="Depo">{depotLabel(x.depo) || '-'}</td>
                        <td data-ad="Pozisyon">
                          {x.pozisyon}
                          {x.temsilci ? <span className="iptal-temsilci">{x.temsilci}</span> : null}
                        </td>
                        <td className="td-num k-tutar">{formatMoney(x.toplam)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={7}>Toplam, {toplam.adet} fatura</td>
                      <td className="td-num">{formatMoney(toplam.toplam)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
            {satirlar.length > sinir ? (
              <button className="btn btn-secondary netsis-devam" type="button" onClick={() => setSinir(sinir + SAYFA)}>
                Daha fazla göster ({satirlar.length - sinir} fatura daha)
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  )
}
