import { useEffect, useMemo, useState } from 'react'
import type { ImportFileRow } from '../data/api'
import {
  kontrolExceli,
  kontrolGetir,
  taramaBaslat,
  taramaDurumu,
  type FaturaKontrolu,
  type KontrolFaturasi,
  type Tarama,
} from '../data/faturaKontrol'
import { depotLabel } from '../domain/depo'
import {
  elogoHucresi,
  faturaSuz,
  kontrolOzeti,
  netsisHucresi,
  suzgecler,
  type KontrolSuzgeci,
} from '../domain/faturaKontrol'
import { formatDateTimeTr, formatMoney } from '../domain/format'
import { depoListesi } from '../domain/nakit'
import { adet } from '../domain/raporMetni'
import { indir } from './indir'

const SAYFA = 100
const TARAMA_ARALIGI = 1500
const hataMetni = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Fatura kontrolü yapılamadı')

/** Dosyadaki her fatura e-Logo'da ve Netsis'te var mı: gün ve depo bazında rapor. İkisinden de yalnızca okunur. */
export function FaturaKontrolPage(props: {
  tarih: string
  depo: string
  dosyalar: ImportFileRow[]
  tarayabilir: boolean
}) {
  const [gun, setGun] = useState(props.tarih)
  const [secilenDepo, setDepo] = useState(props.depo)
  const [veri, setVeri] = useState<{ anahtar: string; kontrol: FaturaKontrolu | null; hata: string } | null>(null)
  const [tarama, setTarama] = useState<Tarama | null>(null)
  const [surum, setSurum] = useState(0)
  const [secilenSuzgec, setSuzgec] = useState<KontrolSuzgeci>('sorunlu')
  const [ara, setAra] = useState('')
  const [sinir, setSinir] = useState(SAYFA)
  const [islemHatasi, setIslemHatasi] = useState('')
  const [mesgul, setMesgul] = useState(false)

  const depolar = depoListesi(props.dosyalar, '')
  const depo = secilenDepo || depolar[0]
  const kapsam = `${gun}|${depo}`
  const anahtar = `${kapsam}|${surum}`

  useEffect(() => {
    if (!gun || !depo) return
    let gecerli = true
    kontrolGetir(gun, depo).then(
      (kontrol) => {
        if (!gecerli) return
        setVeri({ anahtar, kontrol, hata: '' })
        setTarama(kontrol.tarama)
      },
      (e: unknown) => gecerli && setVeri({ anahtar, kontrol: null, hata: hataMetni(e) }),
    )
    return () => {
      gecerli = false
    }
  }, [anahtar, gun, depo])

  // Tarama sürerken ilerleme sorulur; bitince liste yenilenir.
  const suruyor = tarama?.suruyor === true
  useEffect(() => {
    if (!suruyor) return
    let gecerli = true
    const z = window.setInterval(() => {
      taramaDurumu(gun, depo).then(
        (t) => {
          if (!gecerli) return
          setTarama(t)
          if (!t.suruyor) setSurum((n) => n + 1)
        },
        () => undefined,
      )
    }, TARAMA_ARALIGI)
    return () => {
      gecerli = false
      window.clearInterval(z)
    }
  }, [suruyor, gun, depo])

  // Aynı gün ve depo yenilenirken eski liste ekranda kalır.
  const goster = veri?.anahtar.startsWith(`${kapsam}|`) ? veri : null
  const kontrol = goster?.kontrol ?? null
  const satirlar = useMemo(() => kontrol?.satirlar ?? [], [kontrol])
  const ozet = useMemo(() => kontrolOzeti(satirlar), [satirlar])
  const dugmeler = useMemo(() => suzgecler(satirlar), [satirlar])
  const suzgec = dugmeler.some((x) => x.anahtar === secilenSuzgec) ? secilenSuzgec : 'sorunlu'
  const liste = useMemo(() => faturaSuz(satirlar, suzgec, ara), [satirlar, suzgec, ara])

  const degistir = (is: () => void) => {
    is()
    setSinir(SAYFA)
    setIslemHatasi('')
  }
  const calistir = async (is: () => Promise<void>) => {
    setMesgul(true)
    setIslemHatasi('')
    try {
      await is()
    } catch (e) {
      setIslemHatasi(hataMetni(e))
    } finally {
      setMesgul(false)
    }
  }
  const tara = () =>
    calistir(async () => {
      await taramaBaslat(gun, depo)
      setTarama({ suruyor: true, gun, yapilan: 0, toplam: 0, hata: '' })
    })
  const excel = () =>
    calistir(async () => {
      const d = await kontrolExceli(gun, depo)
      indir(d.ad, d.veri)
    })

  return (
    <div className="netsis iptal fatura-kontrol">
      <div className="netsis-ust">
        <div className="netsis-alan">
          <label htmlFor="kontrolGun">Gün</label>
          <input id="kontrolGun" type="date" value={gun} onChange={(e) => degistir(() => setGun(e.target.value))} />
        </div>
        <div className="netsis-alan">
          <label htmlFor="kontrolDepo">Depo</label>
          <select id="kontrolDepo" value={depo} onChange={(e) => degistir(() => setDepo(e.target.value))}>
            {depolar.map((d) => (
              <option key={d} value={d}>
                {depotLabel(d)}
              </option>
            ))}
          </select>
        </div>
        <div className="netsis-ust-islem">
          {props.tarayabilir ? (
            <button
              className="btn btn-secondary"
              type="button"
              disabled={mesgul || suruyor || satirlar.length === 0}
              onClick={() => void tara()}
            >
              {suruyor ? 'Taranıyor…' : "e-Logo'yu tara"}
            </button>
          ) : null}
          <button
            className="btn btn-primary"
            type="button"
            disabled={mesgul || satirlar.length === 0}
            onClick={() => void excel()}
          >
            Excel'e aktar
          </button>
        </div>
      </div>

      {islemHatasi ? (
        <div className="netsis-bildirim sorun" role="alert">
          {islemHatasi}
        </div>
      ) : null}
      {goster?.hata ? (
        <div className="netsis-bildirim sorun" role="alert">
          {goster.hata}{' '}
          <button className="netsis-baglanti" type="button" onClick={() => setSurum((n) => n + 1)}>
            Yeniden dene
          </button>
        </div>
      ) : null}
      {tarama?.hata && !suruyor ? (
        <div className="netsis-bildirim sorun" role="alert">
          Son e-Logo taraması yarım kaldı: {tarama.hata} Yeniden tarayınca kaldığı yerden sürer.
        </div>
      ) : null}
      {suruyor ? (
        <div className="netsis-bildirim" role="status">
          e-Logo taranıyor{tarama.toplam > 0 ? `: ${adet(tarama.yapilan)} / ${adet(tarama.toplam)} belge.` : '…'} Bu
          sırada uygulamayı kullanabilirsiniz.
          {tarama.toplam > 0 ? (
            <progress max={tarama.toplam} value={tarama.yapilan} aria-label="Tarama ilerlemesi" />
          ) : null}
        </div>
      ) : null}
      {kontrol?.netsis.hata ? (
        <div className="netsis-bildirim sorun" role="alert">
          Netsis okunamadı: {kontrol.netsis.hata}
        </div>
      ) : null}

      {!gun ? (
        <p className="netsis-bos">Gün seçin.</p>
      ) : !goster ? (
        <p className="netsis-bos" role="status">
          Faturalar karşılaştırılıyor…
        </p>
      ) : null}
      {kontrol && satirlar.length === 0 ? (
        <p className="netsis-bos">Bu gün ve depo için yüklenmiş fatura yok.</p>
      ) : null}

      {kontrol && satirlar.length > 0 ? (
        <>
          <div className="netsis-panel">
            <dl className="netsis-rakamlar">
              <Rakam ad="Satış dosyasında" sayi={ozet.toplam.adet} alt={formatMoney(ozet.toplam.tutar)} />
              <Rakam
                ad="e-Logo'da var"
                sayi={ozet.elogo.VAR}
                alt={
                  ozet.elogo.BILINMIYOR > 0
                    ? `${adet(ozet.elogo.BILINMIYOR)} faturaya bakılmadı`
                    : `${adet(ozet.elogo.YOK)} yok`
                }
              />
              <Rakam
                ad="Netsis'te var"
                sayi={ozet.netsis.VAR}
                alt={ozet.netsis.BILINMIYOR > 0 ? 'Bakılamadı' : `${adet(ozet.netsis.YOK)} yok`}
              />
              <Rakam
                ad="Sorunlu"
                sayi={ozet.sorunlu.adet}
                alt={formatMoney(ozet.sorunlu.tutar)}
                sorun={ozet.sorunlu.adet > 0}
              />
            </dl>
            <p className="netsis-alt">
              Netsis: {kontrol.netsis.sirket}, yalnızca okundu. e-Logo:{' '}
              {kontrol.taramaZamani ? `${formatDateTimeTr(kontrol.taramaZamani)} taraması` : 'bu gün henüz taranmadı'}.
            </p>
          </div>

          <div className="netsis-panel netsis-liste">
            <div className="netsis-suzgec">
              <div className="netsis-secenekler" role="group" aria-label="Sonuç">
                {dugmeler.map((x) => (
                  <button
                    key={x.anahtar}
                    type="button"
                    aria-pressed={suzgec === x.anahtar}
                    onClick={() => degistir(() => setSuzgec(x.anahtar))}
                  >
                    {x.ad} <span>{adet(x.adet)}</span>
                  </button>
                ))}
              </div>
              <input
                type="search"
                aria-label="Fatura, müşteri ya da pozisyon ara"
                placeholder="Fatura, müşteri ya da pozisyon ara"
                value={ara}
                onChange={(e) => degistir(() => setAra(e.target.value))}
              />
            </div>
            {liste.length === 0 ? (
              <p className="netsis-bos">
                {suzgec === 'sorunlu' && !ara
                  ? kontrol.taramaZamani
                    ? 'Sorunlu fatura yok. Dosyadaki faturalar e-Logo ve Netsis ile tutuyor.'
                    : 'Şu an görünen sorun yok, ama e-Logo henüz taranmadı.'
                  : 'Aramaya uyan fatura yok.'}
              </p>
            ) : (
              <div className="netsis-kaydir">
                <table className="netsis-tablo tel-kart">
                  <thead>
                    <tr>
                      <th>Fatura</th>
                      <th>Müşteri</th>
                      <th>Pozisyon</th>
                      <th className="td-num">Tutar</th>
                      <th>Dosyada</th>
                      <th>e-Logo</th>
                      <th>Netsis</th>
                    </tr>
                  </thead>
                  <tbody>
                    {liste.slice(0, sinir).map((x) => (
                      <Satir key={x.kod} f={x} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {liste.length > sinir ? (
              <button className="btn btn-secondary netsis-devam" type="button" onClick={() => setSinir(sinir + SAYFA)}>
                Daha fazla göster ({adet(liste.length - sinir)} fatura daha)
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  )
}

const Rakam = (p: { ad: string; sayi: number; alt: string; sorun?: boolean }) => (
  <div>
    <dt>{p.ad}</dt>
    <dd className={p.sorun ? 'kontrol-sorun' : undefined}>{adet(p.sayi)}</dd>
    <dd className="iptal-adet">{p.alt}</dd>
  </div>
)

function Satir({ f }: { f: KontrolFaturasi }) {
  const e = elogoHucresi(f)
  const n = netsisHucresi(f)
  return (
    <tr>
      <td className="netsis-no" data-ad="Fatura">
        {f.faturaNo || f.kod}
        <span className="iptal-temsilci">
          {f.kesim.slice(8, 10)}.{f.kesim.slice(5, 7)}.{f.kesim.slice(0, 4)} {f.kesim.slice(11, 16)}
        </span>
      </td>
      <td className="k-ad">
        {f.unvan}
        <div className="netsis-alt">{f.cariKod}</div>
      </td>
      <td data-ad="Pozisyon">
        {f.pozisyon}
        {f.temsilci ? <span className="iptal-temsilci">{f.temsilci}</span> : null}
      </td>
      <td className="td-num k-tutar">{formatMoney(f.tutar)}</td>
      <td data-ad="Dosyada">{f.iptal ? <span className="netsis-rozet eski">İptal</span> : 'Geçerli'}</td>
      <td data-ad="e-Logo">
        <span className={`netsis-rozet ${e.tur}`}>{e.metin}</span>
        {e.alt ? <div className="netsis-alt">{e.alt}</div> : null}
      </td>
      <td data-ad="Netsis">
        <span className={`netsis-rozet ${n.tur}`}>{n.metin}</span>
      </td>
    </tr>
  )
}
