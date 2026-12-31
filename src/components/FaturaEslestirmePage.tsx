import { useEffect, useMemo, useState } from 'react'
import {
  eslesmeExceli,
  eslesmeGetir,
  eslesmeTara,
  eslesmeTaramaDurumu,
  type Eslesme,
  type EslesmeSatiri,
  type EslesmeSuzgeci,
  type EslesmeTaramasi,
  type Yon,
} from '../data/faturaEslestirme'
import { SONUC, SORUNLAR, elogoAyrintisi, numaralar, sonucDugmeleri, sorunSayisi } from '../domain/faturaEslestirme'
import { formatDateTr, formatMoney } from '../domain/format'
import { adet } from '../domain/raporMetni'
import { indir } from './indir'

const SAYFA = 100
const TARAMA_ARALIGI = 1500
const hataMetni = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Fatura eşleştirme yapılamadı')
const dun = () => new Date(Date.now() - 86_400_000).toLocaleDateString('en-CA')

/** Netsis'teki bütün şubelerin gelen ve giden faturaları e-Logo ile iki yönlü karşılaştırılır. İkisinden de yalnızca okunur. */
export function FaturaEslestirmePage({ tarih, tarayabilir }: { tarih: string; tarayabilir: boolean }) {
  const [bas, setBas] = useState(tarih || dun)
  const [bit, setBit] = useState(tarih || dun)
  const [yon, setYon] = useState<Yon>('GIDEN')
  const [sirket, setSirket] = useState('')
  const [sube, setSube] = useState('')
  const [sonuc, setSonuc] = useState<EslesmeSuzgeci['sonuc']>('SORUNLU')
  const [yazilan, setYazilan] = useState('')
  const [ara, setAra] = useState('')
  const [sinir, setSinir] = useState(SAYFA)
  const [surum, setSurum] = useState(0)
  const [veri, setVeri] = useState<{ kapsam: string; istek: string; eslesme: Eslesme | null; hata: string } | null>(null)
  const [tarama, setTarama] = useState<EslesmeTaramasi | null>(null)
  const [islemHatasi, setIslemHatasi] = useState('')
  const [mesgul, setMesgul] = useState(false)

  // Her tuşta sunucuya gidilmesin.
  useEffect(() => {
    const z = window.setTimeout(() => setAra(yazilan.trim()), 350)
    return () => window.clearTimeout(z)
  }, [yazilan])

  const kapsam = `${bas}|${bit}|${yon}|${sirket}`
  const istek = `${kapsam}|${sonuc}|${sube}|${ara}|${sinir}|${surum}`
  useEffect(() => {
    if (!bas || !bit) return
    let gecerli = true
    eslesmeGetir({ bas, bit, yon, sirket }, { sonuc, sube, ara }, sinir).then(
      (eslesme) => {
        if (!gecerli) return
        setVeri({ kapsam, istek, eslesme, hata: '' })
        // Taramayı başlatmadan önce gönderilmiş isteğin eski cevabı ilerlemeyi silmesin.
        setTarama((t) => (t?.suruyor ? t : eslesme.tarama))
      },
      (e: unknown) => gecerli && setVeri({ kapsam, istek, eslesme: null, hata: hataMetni(e) }),
    )
    return () => {
      gecerli = false
    }
  }, [istek, kapsam, bas, bit, yon, sirket, sonuc, sube, ara, sinir, surum])

  const suruyor = tarama?.suruyor === true
  useEffect(() => {
    if (!suruyor) return
    const z = window.setInterval(() => {
      eslesmeTaramaDurumu().then(
        (t) => {
          setTarama(t)
          if (!t.suruyor) setSurum((n) => n + 1)
        },
        () => undefined,
      )
    }, TARAMA_ARALIGI)
    return () => window.clearInterval(z)
  }, [suruyor])

  const goster = veri?.kapsam === kapsam ? veri : null
  const e = goster?.eslesme ?? null
  const yenileniyor = veri?.istek !== istek
  const dugmeler = useMemo(() => sonucDugmeleri(e?.ozet ?? [], sube), [e, sube])
  const sorunlu = (e?.ozet ?? []).filter((x) => sorunSayisi(x) > 0).length
  const bakilmadi = (e?.ozet ?? []).some((x) => x.sayilar.BAKILMADI)
  const degistir = (is: () => void) => {
    is()
    setSinir(SAYFA)
    setIslemHatasi('')
  }
  /** Tarih ya da yön değişince önceki süzgeç boş liste göstermesin. */
  const kapsamDegistir = (is: () => void) =>
    degistir(() => {
      is()
      setSonuc('SORUNLU')
      setSube('')
    })
  const calistir = async (is: () => Promise<void>) => {
    setMesgul(true)
    setIslemHatasi('')
    try {
      await is()
    } catch (h) {
      setIslemHatasi(hataMetni(h))
    } finally {
      setMesgul(false)
    }
  }
  const tara = () =>
    calistir(async () => {
      await eslesmeTara(bas, bit)
      setTarama({ suruyor: true, adim: 'Başlıyor', yapilan: 0, toplam: 0, hata: '', uyarilar: [] })
    })
  const excel = () =>
    calistir(async () => {
      const d = await eslesmeExceli({ bas, bit, yon, sirket }, { sonuc, sube, ara })
      indir(d.ad, d.veri)
    })

  return (
    <div className="netsis iptal eslestirme">
      <div className="netsis-ust">
        <div className="netsis-alan">
          <label htmlFor="eslesmeBas">Başlangıç</label>
          <input id="eslesmeBas" type="date" value={bas} onChange={(x) => kapsamDegistir(() => setBas(x.target.value))} />
        </div>
        <div className="netsis-alan">
          <label htmlFor="eslesmeBit">Bitiş</label>
          <input id="eslesmeBit" type="date" value={bit} onChange={(x) => kapsamDegistir(() => setBit(x.target.value))} />
        </div>
        <div className="netsis-alan">
          <label htmlFor="eslesmeSirket">Netsis veritabanı</label>
          <select id="eslesmeSirket" value={sirket || (e?.sirket ?? '')} onChange={(x) => kapsamDegistir(() => setSirket(x.target.value))}>
            {[...new Set([...(e ? [e.sirket] : []), ...(sirket ? [sirket] : []), ...(e?.veritabanlari ?? [])])].map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </div>
        <div className="netsis-ust-islem">
          {tarayabilir ? <button className="btn btn-secondary" type="button" disabled={mesgul || suruyor || !bas || !bit} onClick={() => void tara()}>{suruyor ? 'Taranıyor…' : "e-Logo'yu tara"}</button> : null}
          <button className="btn btn-primary" type="button" disabled={mesgul || !e || e.bulunan === 0} onClick={() => void excel()}>Excel'e aktar</button>
        </div>
      </div>
      <div className="netsis-secenekler eslestirme-yon" role="group" aria-label="Yön">
        {([['GIDEN', 'Giden faturalar'], ['GELEN', 'Gelen faturalar']] as const).map(([k, ad]) => (
          <button key={k} type="button" aria-pressed={yon === k} onClick={() => kapsamDegistir(() => setYon(k))}>{ad}</button>
        ))}
      </div>

      {islemHatasi ? <div className="netsis-bildirim sorun" role="alert">{islemHatasi}</div> : null}
      {goster?.hata ? (
        <div className="netsis-bildirim sorun" role="alert">
          {goster.hata} <button className="netsis-baglanti" type="button" onClick={() => setSurum((n) => n + 1)}>Yeniden dene</button>
        </div>
      ) : null}
      {tarama?.hata && !suruyor ? <div className="netsis-bildirim sorun" role="alert">Son e-Logo taraması yarım kaldı: {tarama.hata} Yeniden tarayınca kaldığı yerden sürer.</div> : null}
      {!suruyor ? tarama?.uyarilar.map((x) => <div key={x} className="netsis-bildirim uyari">{x}</div>) : null}
      {suruyor ? (
        <div className="netsis-bildirim" role="status">
          {tarama.adim}{tarama.toplam > 0 ? `: ${adet(tarama.yapilan)} / ${adet(tarama.toplam)}` : '…'} Bu sırada uygulamayı kullanabilirsiniz.
          {tarama.toplam > 0 ? <progress max={tarama.toplam} value={tarama.yapilan} aria-label="Tarama ilerlemesi" /> : null}
        </div>
      ) : null}
      {e && e.bakilmayanGun > 0 && !suruyor ? (
        <div className="netsis-bildirim uyari">{adet(e.bakilmayanGun)} gün e-Logo'da henüz tam taranmadı; o günler için liste eksiktir. {tarayabilir ? '"e-Logo\'yu tara" deyin.' : 'Taramayı Admin ya da Planlama/Muhasebe başlatır.'}</div>
      ) : null}

      {!bas || !bit ? <p className="netsis-bos">Tarih aralığı seçin.</p> : !goster ? <p className="netsis-bos" role="status">Netsis ve e-Logo karşılaştırılıyor…</p> : null}
      {e && e.ozet.length === 0 ? <p className="netsis-bos">Bu aralıkta fatura yok.</p> : null}

      {e && e.ozet.length > 0 ? (
        <>
          <div className="netsis-panel netsis-liste">
            <div className="netsis-kaydir">
              <table className="netsis-tablo eslestirme-ozet">
                <thead>
                  <tr>
                    <th>Şube</th>
                    <th className="td-num">Fatura</th>
                    <th className="td-num">Tamam</th>
                    {SORUNLAR.map((s) => <th key={s} className="td-num">{SONUC[s].ad}</th>)}
                    {bakilmadi ? <th className="td-num">Bakılmadı</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {e.ozet.map((o) => {
                    const k = o.sube === null ? 'BELIRSIZ' : String(o.sube)
                    return (
                      <tr key={k} className={sube === k ? 'secili' : ''}>
                        <th scope="row"><button className="netsis-baglanti" type="button" aria-pressed={sube === k} onClick={() => degistir(() => setSube(sube === k ? '' : k))}>{o.ad}</button></th>
                        <td className="td-num">{adet(o.toplam)}</td>
                        <td className="td-num">{adet(o.sayilar.TAMAM ?? 0)}</td>
                        {SORUNLAR.map((s) => (
                          <td key={s} className="td-num">
                            {o.sayilar[s] ? <button className="netsis-baglanti kontrol-sorun" type="button" onClick={() => degistir(() => { setSube(k); setSonuc(s) })}>{adet(o.sayilar[s]!)}</button> : <span className="netsis-yok">0</span>}
                          </td>
                        ))}
                        {bakilmadi ? <td className="td-num">{adet(o.sayilar.BAKILMADI ?? 0)}</td> : null}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="netsis-alt eslestirme-not">
              Netsis {e.sirket} ve e-Logo yalnızca okundu. {sorunlu === 0 ? 'Hiçbir şubede sorun yok.' : ''}
              {yon === 'GELEN' ? " Gelen e-Arşiv faturaları e-Logo'da listelenmez; \"e-Logo'da yok\" görünen alış faturası e-Arşiv olabilir." : ''}
            </p>
          </div>

          <div className="netsis-panel netsis-liste" aria-busy={yenileniyor}>
            <div className="netsis-suzgec">
              <div className="netsis-secenekler" role="group" aria-label="Sonuç">
                {dugmeler.map((x) => <button key={x.anahtar} type="button" aria-pressed={sonuc === x.anahtar} onClick={() => degistir(() => setSonuc(x.anahtar))}>{x.ad} <span>{adet(x.adet)}</span></button>)}
              </div>
              <input type="search" aria-label="Fatura numarası, unvan ya da cari ara" placeholder="Fatura no (15 ya da 16 hane), unvan, cari" value={yazilan} onChange={(x) => degistir(() => setYazilan(x.target.value))} />
            </div>
            {sube ? <p className="netsis-alt eslestirme-not">Yalnızca {e.ozet.find((o) => (o.sube === null ? 'BELIRSIZ' : String(o.sube)) === sube)?.ad}. <button className="netsis-baglanti" type="button" onClick={() => degistir(() => setSube(''))}>Bütün şubeleri göster</button></p> : null}
            {e.satirlar.length === 0 ? (
              <p className="netsis-bos">{yenileniyor ? 'Aranıyor…' : sonuc === 'SORUNLU' && !ara ? (e.bakilmayanGun > 0 ? "Şu an görünen sorun yok, ama e-Logo henüz tam taranmadı." : 'Sorunlu fatura yok.') : 'Aramaya uyan fatura yok.'}</p>
            ) : (
              <div className="netsis-kaydir">
                <table className="netsis-tablo tel-kart">
                  <thead><tr><th>Fatura</th><th>{yon === 'GIDEN' ? 'Müşteri' : 'Satıcı'}</th><th>Şube</th><th>Tarih</th><th className="td-num">Tutar</th><th>Sonuç</th></tr></thead>
                  <tbody>{e.satirlar.map((x) => <Satir key={x.id} x={x} sube={e.ozet.find((o) => o.sube === x.sube)?.ad ?? ''} />)}</tbody>
                </table>
              </div>
            )}
            {e.bulunan > e.satirlar.length ? <button className="btn btn-secondary netsis-devam" type="button" disabled={yenileniyor} onClick={() => setSinir(sinir + SAYFA)}>Daha fazla göster ({adet(e.bulunan - e.satirlar.length)} fatura daha)</button> : null}
          </div>
        </>
      ) : null}
    </div>
  )
}

function Satir({ x, sube }: { x: EslesmeSatiri; sube: string }) {
  const no = numaralar(x)
  const s = SONUC[x.sonuc]
  const ayrinti = [elogoAyrintisi(x), x.iade ? 'İade faturası' : '', x.not].filter(Boolean).join('. ')
  return (
    <tr>
      <td className="netsis-no" data-ad="Fatura">{no.ust}<span className="iptal-temsilci">{no.alt}</span></td>
      <td className="k-ad">{x.unvan || '-'}<div className="netsis-alt">{[x.cariKod, x.vergiNo].filter(Boolean).join(', ')}</div></td>
      <td data-ad="Şube">{sube}</td>
      <td data-ad="Tarih">{formatDateTr(x.tarih)}{x.elogoTarihi ? <div className="netsis-alt">e-Logo: {formatDateTr(x.elogoTarihi)}</div> : null}</td>
      <td className="td-num k-tutar">{x.tutar === null ? '-' : formatMoney(x.tutar)}{x.sonuc === 'TUTAR_FARKLI' && x.elogoTutar !== null ? <div className="netsis-alt">e-Logo: {formatMoney(x.elogoTutar)}</div> : null}</td>
      <td data-ad="Sonuç"><span className={`netsis-rozet ${s.tur}`}>{s.ad}</span>{ayrinti ? <div className="netsis-alt">{ayrinti}</div> : null}</td>
    </tr>
  )
}
