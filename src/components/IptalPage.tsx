import { useEffect, useMemo, useState } from 'react'
import type { ImportFileRow } from '../data/api'
import { elogodanSorgula, iptalDurumuYaz, iptalExceli, iptalleriGetir, type DurumKaydi, type DurumSuzgeci, type ElogoKaydi, type IptalFatura, type IptalListesi, type ManuelDurum } from '../data/iptal'
import { depotLabel } from '../domain/depo'
import { formatDateTimeTr, formatDateTr, formatMoney } from '../domain/format'
import { aralikHatasi, DURUM_ADI, depoOzeti, durumSayilari, durumuUyan, elogoSonucu, faturaToplami, alicidaGecerli, tamamNedeni, varsayilanAralik } from '../domain/iptal'
import { indir } from './indir'
import { Modal } from './Modal'

const SAYFA = 100
const SUZGECLER: Array<[DurumSuzgeci, string]> = [['', 'Hepsi'], ['BEKLIYOR', 'Bekliyor'], ['TAMAMLANDI', 'Tamamlandı'], ['IADE_KESILDI', 'İade kesildi'], ['GIB_IPTAL', "GİB'den iptal"]]
const hataMetni = (e: unknown, yoksa: string) => (e instanceof Error && e.message ? e.message : yoksa)
const bugun = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** İptal edilen e-Faturalar, elle eklenen durumları ve e-Logo'daki alıcı yanıtları. */
export function IptalPage({ tarih, dosyalar, durumEkleyebilir }: { tarih: string; dosyalar: ImportFileRow[]; durumEkleyebilir: boolean }) {
  // Kullanıcı tarih seçene kadar aralık, uygulamada seçili günü izler.
  const [secilen, setSecilen] = useState<{ bas: string; bit: string } | null>(null)
  const [depo, setDepo] = useState('')
  const [durum, setDurum] = useState<DurumSuzgeci>('')
  const [secili, setSecili] = useState<IptalFatura | null>(null)
  const [yenile, setYenile] = useState(0)
  const [veri, setVeri] = useState<(IptalListesi & { anahtar: string; hata: string }) | null>(null)
  const [sinir, setSinir] = useState(SAYFA)
  const [indiriliyor, setIndiriliyor] = useState(false)
  const [islemHatasi, setIslemHatasi] = useState('')
  const [sorguluyor, setSorguluyor] = useState(false)

  const { bas, bit } = secilen ?? varsayilanAralik(tarih, bugun())
  const uyari = aralikHatasi(bas, bit)
  const anahtar = `${bas}|${bit}|${depo}|${yenile}`

  useEffect(() => {
    if (uyari) return
    let gecerli = true
    const z = window.setTimeout(() => {
      iptalleriGetir({ bas, bit, depo, durum: '' })
        .then((l) => gecerli && setVeri({ anahtar, satirlar: l.satirlar, taninmayan: l.taninmayan, hata: '' }))
        .catch(
          (e: unknown) =>
            gecerli && setVeri({ anahtar, satirlar: [], taninmayan: 0, hata: hataMetni(e, 'İptal e-Faturalar alınamadı') }),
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
  const sayilar = useMemo(() => durumSayilari(liste ?? []), [liste])
  const satirlar = useMemo(() => durumuUyan(liste ?? [], durum), [liste, durum])
  const toplam = useMemo(() => faturaToplami(satirlar), [satirlar])

  const gecerli = useMemo(() => alicidaGecerli(liste ?? []).length, [liste])

  const degistir = (is: () => void) => {
    is()
    setSinir(SAYFA)
    setIslemHatasi('')
  }
  const sorgula = async () => {
    setSorguluyor(true)
    setIslemHatasi('')
    try {
      const l = await elogodanSorgula({ bas, bit, depo })
      // Sorgu sürerken tarih ya da depo değiştiyse gelen liste ekrandakinin yerine geçmez.
      setVeri((v) => (v?.anahtar === anahtar ? { ...v, satirlar: l.satirlar, taninmayan: l.taninmayan } : v))
    } catch (e) {
      setIslemHatasi(hataMetni(e, "e-Logo'dan sorgulanamadı"))
    } finally {
      setSorguluyor(false)
    }
  }
  const excelAl = async () => {
    setIndiriliyor(true)
    setIslemHatasi('')
    try {
      const d = await iptalExceli({ bas, bit, depo, durum })
      indir(d.ad, d.veri)
    } catch (e) {
      setIslemHatasi(hataMetni(e, 'Excel dosyası alınamadı'))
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
        <div className="netsis-ust-islem">
          {durumEkleyebilir ? (
            <button className="btn btn-secondary" type="button" disabled={!liste?.length || sorguluyor} onClick={() => void sorgula()}>
              {sorguluyor ? 'Sorgulanıyor…' : "e-Logo'dan sorgula"}
            </button>
          ) : null}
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
      {islemHatasi ? (
        <div className="netsis-bildirim sorun" role="alert">
          {islemHatasi}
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
      {guncel && guncel.taninmayan > 0 ? (
        <div className="netsis-bildirim uyari" role="status">
          {guncel.taninmayan} iptal faturanın numarası e-Fatura ya da e-Arşiv serilerine uymuyor, bu yüzden listede yok.
        </div>
      ) : null}
      {gecerli > 0 ? (
        <div className="netsis-bildirim uyari" role="status">
          {gecerli} fatura satış dosyasında iptal, ama alıcı kabul etmiş (ya da süresi geçtiği için kabul edilmiş sayılmış) ve durumu eklenmemiş.
        </div>
      ) : null}
      {liste?.length === 0 ? <p className="netsis-bos">Bu tarihlerde iptal e-Fatura yok.</p> : null}

      {liste && liste.length > 0 ? (
        <>
          <div className="netsis-panel">
            <dl className="netsis-rakamlar">
              {depoOzeti(liste).map((d) => (
                <div key={d.depo}>
                  <dt>{depotLabel(d.depo) || 'Deposu yazmayan'}</dt>
                  <dd>{formatMoney(d.toplam)}</dd>
                  <dd className="iptal-adet">{d.adet} e-Fatura</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="netsis-panel netsis-liste">
            <div className="netsis-suzgec">
              <div className="netsis-secenekler" role="group" aria-label="Fatura durumu">
                {SUZGECLER.map(([k, ad]) => (
                  <button key={k} type="button" aria-pressed={durum === k} onClick={() => degistir(() => setDurum(k))}>
                    {ad} <span>{sayilar[k]}</span>
                  </button>
                ))}
              </div>
            </div>
            {satirlar.length === 0 ? (
              <p className="netsis-bos">Bu durumda iptal e-Fatura yok.</p>
            ) : (
              <div className="netsis-kaydir">
                <table className="netsis-tablo tel-kart iptal-tablo">
                  <thead>
                    <tr>
                      <th>Fatura</th>
                      <th>Müşteri</th>
                      <th>Depo, pozisyon</th>
                      <th className="td-num">Tutar</th>
                      <th>Durum</th>
                      <th>e-Logo durumu</th>
                      {durumEkleyebilir ? (
                        <th>
                          <span className="netsis-gizli">İşlem</span>
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {satirlar.slice(0, sinir).map((x) => (
                      <tr key={x.kod}>
                        <td className="netsis-no" data-ad="Fatura">
                          {x.faturaNo}
                          <span className="iptal-temsilci">{formatDateTr(x.tarih)}</span>
                        </td>
                        <td className="k-ad">
                          {x.unvan}
                          <div className="netsis-alt">
                            {x.cariKod}
                            {x.vergiNo ? `, vergi no ${x.vergiNo}` : ''}
                          </div>
                        </td>
                        <td data-ad="Depo">
                          {[depotLabel(x.depo), x.pozisyon].filter(Boolean).join(', ')}
                          {x.temsilci ? <span className="iptal-temsilci">{x.temsilci}</span> : null}
                        </td>
                        <td className="td-num k-tutar">{formatMoney(x.toplam)}</td>
                        <td data-ad="Durum">
                          {tamamNedeni(x) ? (
                            <>
                              <span className="netsis-rozet aktarilmis">Tamamlandı</span>
                              <div className="netsis-alt">{tamamNedeni(x)}</div>
                              {x.durum ? (
                                <div className="netsis-alt">
                                  {x.durum.ekleyen}, {formatDateTimeTr(x.durum.zaman)}
                                </div>
                              ) : null}
                            </>
                          ) : (
                            <span className="netsis-rozet uyari">Bekliyor</span>
                          )}
                        </td>
                        <td data-ad="e-Logo">
                          <Elogo kayit={x.elogo} />
                        </td>
                        {durumEkleyebilir ? (
                          <td className="netsis-islem k-islem">
                            {x.durum || !tamamNedeni(x) ? (
                              <button className="btn btn-secondary" type="button" onClick={() => setSecili(x)}>
                                {x.durum ? 'Durumu değiştir' : 'Manuel durum ekle'}
                              </button>
                            ) : null}
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={3}>Toplam, {toplam.adet} fatura</td>
                      <td className="td-num">{formatMoney(toplam.toplam)}</td>
                      <td colSpan={durumEkleyebilir ? 3 : 2} />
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
      {secili ? (
        <DurumPenceresi
          fatura={secili}
          onKapat={() => setSecili(null)}
          onYazildi={(yeni) => {
            setSecili(null)
            setVeri(
              (v) => v && { ...v, satirlar: v.satirlar.map((x) => (x.faturaNo === secili.faturaNo ? { ...x, durum: yeni } : x)) },
            )
          }}
        />
      ) : null}
    </div>
  )
}

function Elogo({ kayit: e }: { kayit: ElogoKaydi | null }) {
  const s = elogoSonucu(e)
  if (!e || !s.tur) return <span className="iptal-elogo">{s.metin}</span>
  return (
    <>
      <span className={`netsis-rozet ${s.tur}`}>{s.metin}</span>
      {e.iptal && e.aciklama ? <div className="netsis-alt">{e.aciklama}</div> : null}
      {!e.iptal && (e.ulasmadi || (e.bulundu && e.yanit === null)) && e.durumAciklama ? <div className="netsis-alt">{e.durumAciklama}</div> : null}
      <div className="netsis-alt">
        {e.gun ? `İptal günü ${formatDateTr(e.gun)}` : `Sorgu ${formatDateTimeTr(e.zaman)}`}
      </div>
    </>
  )
}

/** Seçenek düğmesine basınca kaydedilir, ayrıca onay istenmez; yanlış seçim değiştirilebilir ya da kaldırılabilir. */
function DurumPenceresi(props: {
  fatura: IptalFatura
  onKapat: () => void
  onYazildi: (durum: DurumKaydi | null) => void
}) {
  const { fatura: f, onKapat } = props
  const [mesgul, setMesgul] = useState(false)
  const [hata, setHata] = useState('')
  useEffect(() => {
    const tus = (e: KeyboardEvent) => e.key === 'Escape' && !mesgul && onKapat()
    document.addEventListener('keydown', tus)
    return () => document.removeEventListener('keydown', tus)
  }, [mesgul, onKapat])
  const yaz = async (durum: ManuelDurum | null) => {
    setMesgul(true)
    setHata('')
    try {
      props.onYazildi(await iptalDurumuYaz(f.faturaNo, durum))
    } catch (e) {
      setHata(hataMetni(e, 'Durum kaydedilemedi'))
      setMesgul(false)
    }
  }
  return (
    <Modal title={f.durum ? 'Durumu değiştir' : 'Manuel durum ekle'} open onClose={() => !mesgul && onKapat()}>
      <p className="netsis-ozet">
        <strong>{f.faturaNo}</strong>, {f.unvan}, {formatMoney(f.toplam)}
      </p>
      <div className="iptal-durumlar">
        {(Object.keys(DURUM_ADI) as ManuelDurum[]).map((k) => (
          <button key={k} className="btn btn-secondary" type="button" aria-pressed={f.durum?.kod === k} disabled={mesgul || f.durum?.kod === k} onClick={() => void yaz(k)}>
            {DURUM_ADI[k]}
            {f.durum?.kod === k ? ' (seçili)' : ''}
          </button>
        ))}
      </div>
      {hata ? (
        <div className="netsis-bildirim sorun" role="alert">
          {hata}
        </div>
      ) : null}
      <div className="netsis-dugmeler">
        {f.durum ? (
          <button className="btn btn-danger" type="button" disabled={mesgul} onClick={() => void yaz(null)}>
            Durumu kaldır
          </button>
        ) : null}
        <button className="btn btn-secondary" type="button" disabled={mesgul} onClick={onKapat}>
          Vazgeç
        </button>
      </div>
    </Modal>
  )
}
