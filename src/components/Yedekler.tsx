import { useEffect, useState } from 'react'
import { GERI_DON_ONAYI, yedegeDon, yedekAl, yedekEtkisiGetir, yedekleriGetir, type Yedek, type YedekEtkisi, type YedekListesi } from '../data/yedek'
import { formatDateTimeTr } from '../domain/format'
import { boyutMetni, kaybolacaklar, onayUygun, turMetni } from '../domain/yedek'
import { Modal } from './Modal'
import type { Bildir } from './YonetimPage'

const SAYFA = 10
const hataMetni = (e: unknown, yoksa: string) => (e instanceof Error && e.message ? e.message : yoksa)

/** Uygulamanın kendi verisinin yedeği: alma ve geri dönme. */
export function Yedekler({ bildir }: { bildir: Bildir }) {
  const [veri, setVeri] = useState<(YedekListesi & { hata: string }) | null>(null)
  const [surum, setSurum] = useState(0)
  const [sinir, setSinir] = useState(SAYFA)
  const [aliniyor, setAliniyor] = useState(false)
  const [secili, setSecili] = useState<Yedek | null>(null)

  useEffect(() => {
    let gecerli = true
    yedekleriGetir()
      .then((v) => gecerli && setVeri({ ...v, hata: '' }))
      .catch((e: unknown) => gecerli && setVeri({ klasor: '', yedekler: [], otomatik: { acik: true, hata: '' }, hata: hataMetni(e, 'Yedekler alınamadı') }))
    return () => {
      gecerli = false
    }
  }, [surum])

  const al = async () => {
    setAliniyor(true)
    try {
      const { ad } = await yedekAl()
      bildir('success', `Yedek alındı ve doğrulandı: ${ad}`)
      setSurum((n) => n + 1)
    } catch (e) {
      bildir('error', hataMetni(e, 'Yedek alınamadı'))
    } finally {
      setAliniyor(false)
    }
  }

  return (
    <section className="netsis-panel netsis-liste">
      <div className="yonetim-baslik">
        <div>
          <h3>Yedekler</h3>
          <p className="netsis-alt">Yedek, uygulamadaki bütün veriyi içerir: yüklenen dosyalar, hesaplar, nakit ve Loomis kayıtları, kullanıcılar, ayarlar. Netsis'in kendi verisini içermez.</p>
        </div>
        <button className="btn btn-primary" type="button" disabled={aliniyor || !veri} onClick={() => void al()}>
          {aliniyor ? 'Yedek alınıyor…' : 'Yedek al'}
        </button>
      </div>
      {veri?.klasor ? (
        <p className="netsis-alt yedek-klasor">
          Klasör: <strong>{veri.klasor}</strong>. Disk bozulursa yedek de gider; ara sıra başka bir diske kopyalayın. Dosyada gerçek müşteri verisi vardır.
        </p>
      ) : null}
      {veri?.klasor ? <p className="netsis-alt yedek-klasor">{veri.otomatik.acik ? 'Uygulama açıkken her gün kendiliğinden bir yedek alınır. Eski yedekler silinmez.' : 'Günlük otomatik yedek kapalı.'}</p> : null}
      {veri?.otomatik.hata ? <div className="netsis-bildirim sorun" role="alert">Günlük yedek alınamadı. {veri.otomatik.hata}</div> : null}
      {veri?.hata ? <div className="netsis-bildirim sorun" role="alert">{veri.hata}</div> : null}
      {!veri ? <p className="netsis-bos" role="status">Yedekler alınıyor…</p> : null}
      {veri && !veri.hata && veri.yedekler.length === 0 ? <p className="netsis-bos">Henüz yedek yok.</p> : null}
      {veri && veri.yedekler.length > 0 ? (
        <>
          <div className="netsis-kaydir">
            <table className="netsis-tablo">
              <thead>
                <tr><th>Yedek zamanı</th><th>Nasıl alındı</th><th className="td-num">Boyut</th><th><span className="netsis-gizli">İşlem</span></th></tr>
              </thead>
              <tbody>
                {veri.yedekler.slice(0, sinir).map((y) => (
                  <tr key={y.ad}>
                    <td className="netsis-no"><strong>{formatDateTimeTr(y.zaman)}</strong></td>
                    <td>{turMetni(y)}<div className="netsis-alt silme-ad">{y.ad}</div></td>
                    <td className="td-num">{boyutMetni(y.boyut)}</td>
                    <td className="netsis-islem"><button className="btn btn-secondary" type="button" disabled={aliniyor} onClick={() => setSecili(y)}>Bu yedeğe dön</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {veri.yedekler.length > sinir ? <button className="btn btn-secondary netsis-devam" type="button" onClick={() => setSinir(sinir + SAYFA)}>Daha eski yedekleri göster</button> : null}
        </>
      ) : null}
      {secili ? <GeriDonus yedek={secili} onKapat={() => setSecili(null)} onDegisti={() => setSurum((n) => n + 1)} /> : null}
    </section>
  )
}

function GeriDonus({ yedek, onKapat, onDegisti }: { yedek: Yedek; onKapat: () => void; onDegisti: () => void }) {
  const [etki, setEtki] = useState<YedekEtkisi | 'alinamadi' | null>(null)
  const [onay, setOnay] = useState('')
  const [mesgul, setMesgul] = useState(false)
  const [hata, setHata] = useState('')
  const [bitti, setBitti] = useState(false)

  useEffect(() => {
    let gecerli = true
    yedekEtkisiGetir(yedek.ad).then((e) => gecerli && setEtki(e), () => gecerli && setEtki('alinamadi'))
    return () => {
      gecerli = false
    }
  }, [yedek.ad])

  const don = async () => {
    setMesgul(true)
    setHata('')
    try {
      await yedegeDon(yedek.ad, GERI_DON_ONAYI)
      setBitti(true)
    } catch (e) {
      setHata(hataMetni(e, 'Yedeğe dönülemedi'))
      onDegisti()
    } finally {
      setMesgul(false)
    }
  }

  const an = formatDateTimeTr(yedek.zaman)
  if (bitti)
    // Ekrandaki bütün bilgiler eskidir; sayfa yenilenmeden devam edilmez.
    return (
      <Modal title="Yedeğe dönüldü" open onClose={() => window.location.reload()}>
        <p className="netsis-ozet">Uygulama verisi {an} hâline getirildi. Önceki hâl, listede "Geri dönmeden önceki hâl" adıyla duruyor.</p>
        <div className="netsis-dugmeler">
          <button className="btn btn-primary" type="button" onClick={() => window.location.reload()}>Uygulamayı yenile</button>
        </div>
      </Modal>
    )
  const gidecek = etki && etki !== 'alinamadi' ? kaybolacaklar(etki) : ''
  return (
    <Modal title={`${an} yedeğine dönülsün mü?`} open onClose={() => !mesgul && onKapat()}>
      <p className="netsis-ozet">Bu yedekten sonra uygulamada yapılan her şey gider; kullanıcılar ve şifreler de o günkü hâline döner. Şimdiki hâlin yedeği önce kendiliğinden alınır.</p>
      {etki === null ? <p className="netsis-alt" role="status">Yedekten sonra yapılanlar sayılıyor…</p> : null}
      {gidecek ? <div className="netsis-bildirim uyari" role="status">Gidecek: {gidecek}.</div> : null}
      {etki && etki !== 'alinamadi' && etki.netsis > 0 ? (
        <div className="netsis-bildirim sorun" role="alert">
          Bu yedekten sonra Netsis'e {etki.netsis.toLocaleString('tr-TR')} belge aktarıldı. Onlar Netsis'te kalır, ama burada aktarılmamış görünür. Mümkünse önce o aktarımları geri alın.
        </div>
      ) : null}
      <div className="netsis-alan yedek-onay">
        <label htmlFor="yedekOnay">Onaylamak için {GERI_DON_ONAYI} yazın</label>
        <input id="yedekOnay" value={onay} disabled={mesgul} autoComplete="off" onChange={(e) => setOnay(e.target.value)} />
      </div>
      {mesgul ? <p className="netsis-alt" role="status">Geri dönülüyor. Pencereyi kapatmayın; bu sırada kimse uygulamayı kullanamaz.</p> : null}
      {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : null}
      <div className="netsis-dugmeler">
        <button className="btn btn-secondary" type="button" disabled={mesgul} onClick={onKapat}>Vazgeç</button>
        <button className="btn btn-danger" type="button" disabled={mesgul || etki === null || !onayUygun(onay, GERI_DON_ONAYI)} onClick={() => void don()}>
          {mesgul ? 'Geri dönülüyor…' : 'Yedeğe dön'}
        </button>
      </div>
    </Modal>
  )
}
