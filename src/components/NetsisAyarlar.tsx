import { useEffect, useState } from 'react'
import { netsisAyarOku, netsisAyarYaz, netsisDogrula, netsisTanimlar, netsisVeritabani, netsisVeritabanlari, type NetsisAyar, type SubeAyari, type Tanim, type VeritabaniBilgisi } from '../data/netsis'
import { DEPOLAR, depotLabel } from '../domain/depo'
import { formatDateTr } from '../domain/format'
import { ZORUNLU_ALANLAR, ayarDegisti, eksikAlanlar } from '../domain/netsisDurum'

const ODEME = [['Nakit', 'Nakit'], ['Havale', 'Havale'], ['NakitVeHavale', 'Nakit ve havale birlikte'], ['Vadeli', 'Vadeli']] as const
const VERITABANI_ADI = /^[\p{L}\p{N}_]{1,64}$/u
export type NetsisBolumu = 'netsis-veritabani' | 'netsis-depolar' | 'netsis-odeme' | 'netsis-dogrula'
type Tanimlar = { kasalar: Tanim[]; odemeKodlari: Tanim[] }
type Sunucu = { yazmaAcik: boolean; sunucu: string; servis: boolean; cariVarsayilan: string }
/** Son denenen ad ve sonucu; ad değişince geçersizleşir. */
type Deneme = { yazilan: string; bilgi?: VeritabaniBilgisi; hata?: string }
const hataMetni = (e: unknown) => (e instanceof Error ? e.message : 'Beklenmeyen hata')
const ayni = (a: string, b: string) => a.trim().toLocaleUpperCase('en') === b.trim().toLocaleUpperCase('en')

/** Netsis ayarlarının bölümleri; hepsi tek taslak üzerinde çalışır ve birlikte kaydedilir. */
export function NetsisAyarlar(props: { bolum: NetsisBolumu; tarih: string; depo: string; onDurum: (d: '' | 'kaydedilmedi' | 'eksik') => void }) {
  const { bolum, onDurum } = props
  const [ilk, setIlk] = useState<NetsisAyar | null>(null)
  const [ayar, setAyar] = useState<NetsisAyar | null>(null)
  const [sunucu, setSunucu] = useState<Sunucu | null>(null)
  const [tanim, setTanim] = useState<{ sirket: string; veri: Tanimlar | null; hata: string } | null>(null)
  const [deneme, setDeneme] = useState<Deneme | null>(null)
  const [depo, setDepo] = useState<string>(DEPOLAR.some(([k]) => k === props.depo) ? props.depo : DEPOLAR[0][0])
  const [hata, setHata] = useState('')
  const [kaydedildi, setKaydedildi] = useState(false)
  const [mesgul, setMesgul] = useState(false)
  const [onay, setOnay] = useState('')

  useEffect(() => {
    netsisAyarOku().then(
      ({ ayar: a, ...s }) => {
        setIlk(a)
        setAyar(a)
        setSunucu(s)
      },
      (e) => setHata(hataMetni(e)),
    )
  }, [])

  // Kasa ve ödeme kodu adları yalnızca varlığı bilinen veritabanından istenir: kayıtlı olan ya da denenip açılan.
  const bilinen = ayar && ilk && sunucu?.servis ? (ayni(ayar.sirket, ilk.sirket) ? ilk.sirket : deneme?.bilgi && ayni(ayar.sirket, deneme.yazilan) ? deneme.bilgi.ad : '') : ''
  useEffect(() => {
    if (!bilinen) return
    let gecerli = true
    netsisTanimlar(bilinen).then(
      (veri) => gecerli && setTanim({ sirket: bilinen, veri, hata: '' }),
      (e) => gecerli && setTanim({ sirket: bilinen, veri: null, hata: hataMetni(e) }),
    )
    return () => {
      gecerli = false
    }
  }, [bilinen])

  const degisti = !!ilk && !!ayar && ayarDegisti(ilk, ayar)
  const eksikDepolar = DEPOLAR.filter(([k]) => ayar?.depolar[k] && eksikAlanlar(ayar.depolar[k]).length > 0)
  const durum = degisti ? (eksikDepolar.length > 0 ? 'eksik' : 'kaydedilmedi') : ''
  useEffect(() => onDurum(durum), [durum, onDurum])

  if (!ayar || !ilk || !sunucu)
    return hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : <p className="netsis-bos">Yükleniyor…</p>

  const sonuc = deneme && ayni(deneme.yazilan, ayar.sirket) ? deneme : null
  const canli = !/^TEST/i.test(ayar.sirket.trim())
  const yazmaAcik = sonuc?.bilgi ? sonuc.bilgi.yazmaAcik : ayni(ayar.sirket, ilk.sirket) ? sunucu.yazmaAcik : !canli
  const canliOnayGerek = canli && ayar.otomatikAktar === true && !(ayni(ilk.sirket, ayar.sirket) && ilk.otomatikAktar)
  const tanimlar = bilinen && tanim?.sirket === bilinen ? tanim.veri : null
  const tanimHatasi = bilinen && tanim?.sirket === bilinen ? tanim.hata : ''
  const adHatasi = !VERITABANI_ADI.test(ayar.sirket.trim()) || !!(ayar.cariVeritabani?.trim() && !VERITABANI_ADI.test(ayar.cariVeritabani.trim()))
  const onayBekliyor = canliOnayGerek && !ayni(onay, ayar.sirket)
  const guncelle = (a: NetsisAyar) => {
    setAyar(a)
    setKaydedildi(false)
    setHata('')
  }
  const kaydet = async () => {
    setMesgul(true)
    setHata('')
    try {
      const r = await netsisAyarYaz(ayar, onay.trim())
      setIlk(r.ayar)
      setAyar(r.ayar)
      setSunucu(await netsisAyarOku().catch(() => sunucu))
      setOnay('')
      setKaydedildi(true)
    } catch (e) {
      setHata(hataMetni(e))
    } finally {
      setMesgul(false)
    }
  }
  const listeUyarisi = (ne: string) =>
    !sunucu.servis ? (
      <div className="netsis-bildirim uyari">Netsis servisine ulaşılamadı; {ne} elle yazabilirsiniz.</div>
    ) : !bilinen ? (
      <div className="netsis-bildirim uyari">Yazdığınız veritabanı henüz denenmedi. Veritabanı bölümünde bağlantıyı deneyince {ne} listeden seçebilirsiniz.</div>
    ) : tanimHatasi ? (
      <div className="netsis-bildirim uyari">Liste alınamadı; {ne} elle yazabilirsiniz. {tanimHatasi}</div>
    ) : null

  return (
    <div className="yonetim-netsis">
      {bolum === 'netsis-veritabani' ? (
        <VeritabaniBolumu ayar={ayar} sunucu={sunucu} deneme={sonuc} onDeneme={setDeneme} canli={canli} yazmaAcik={yazmaAcik} onayGerek={canliOnayGerek} onay={onay} onOnay={setOnay} onAyar={guncelle} />
      ) : bolum === 'netsis-depolar' ? (
        <section className="netsis-panel">
          <h3>Depolar</h3>
          <p className="netsis-alt">Her deponun faturaları kendi şubesine, nakdi kendi kasasına yazılır.</p>
          <div className="netsis-secenekler" role="group" aria-label="Depo">
            {DEPOLAR.map(([k, ad]) => (
              <button key={k} type="button" aria-pressed={depo === k} onClick={() => setDepo(k)}>
                {ad}{eksikDepolar.some(([x]) => x === k) ? <em>Eksik</em> : null}
              </button>
            ))}
          </div>
          {listeUyarisi('kasa kodunu')}
          <DepoAlanlari key={depo} ad={depotLabel(depo)} deger={ayar.depolar[depo]} kasalar={tanimlar?.kasalar ?? null} onDegis={(x) => guncelle({ ...ayar, depolar: { ...ayar.depolar, [depo]: { ...ayar.depolar[depo], ...x } } })} />
        </section>
      ) : bolum === 'netsis-odeme' ? (
        <section className="netsis-panel">
          <h3>Ödeme kodları</h3>
          <p className="netsis-alt">Faturaya, ödeme tipine göre yazılacak Netsis ödeme kodu.</p>
          {listeUyarisi('kodları')}
          <div className="netsis-form">
            {ODEME.map(([k, ad]) => {
              const deger = ayar.odemeKodlari[k] ?? ''
              const yaz = (v: string) => guncelle({ ...ayar, odemeKodlari: { ...ayar.odemeKodlari, [k]: v } })
              return (
                <div key={k} className="netsis-alan">
                  <label htmlFor={`odeme${k}`}>{ad}</label>
                  {tanimlar ? (
                    <select id={`odeme${k}`} value={deger} onChange={(e) => yaz(e.target.value)}>
                      <option value="">Kod yazma</option>
                      {deger && !tanimlar.odemeKodlari.some((x) => x.kod === deger) ? <option value={deger}>{deger} (Netsis'te yok)</option> : null}
                      {tanimlar.odemeKodlari.map((x) => (
                        <option key={x.kod} value={x.kod}>{x.kod} {x.ad}</option>
                      ))}
                    </select>
                  ) : (
                    <input id={`odeme${k}`} value={deger} onChange={(e) => yaz(e.target.value)} />
                  )}
                </div>
              )
            })}
          </div>
        </section>
      ) : (
        <section className="netsis-panel">
          <Dogrulama tarih={props.tarih} depo={props.depo} sirket={ilk.sirket} degisti={degisti} />
        </section>
      )}
      {degisti || kaydedildi || hata ? (
        <div className="netsis-secim-cubugu" role="status">
          <div>
            <strong>{hata ? 'Kaydedilemedi' : degisti ? 'Netsis ayarlarında kaydedilmemiş değişiklik var' : 'Netsis ayarları kaydedildi'}</strong>
            <span>
              {hata || (!degisti ? 'Aktarmadan önce pozisyonları yeniden kontrol edin.' : adHatasi ? 'Veritabanı adında yalnızca harf, rakam ve alt çizgi olabilir.' : eksikDepolar.length > 0 ? `Zorunlu alanı boş depo: ${eksikDepolar.map(([, ad]) => ad).join(', ')}` : onayBekliyor ? 'Canlı şirkette otomatik aktarımı Veritabanı bölümünde onaylayın.' : '')}
            </span>
          </div>
          {degisti ? (
            <>
              <button
                className="btn btn-secondary"
                type="button"
                disabled={mesgul}
                onClick={() => {
                  guncelle(ilk)
                  setOnay('')
                }}
              >
                Vazgeç
              </button>
              <button className="btn btn-primary" type="button" disabled={mesgul || adHatasi || eksikDepolar.length > 0 || onayBekliyor} onClick={kaydet}>
                {mesgul ? 'Kaydediliyor…' : 'Kaydet'}
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function VeritabaniBolumu(props: {
  ayar: NetsisAyar
  sunucu: Sunucu
  deneme: Deneme | null
  onDeneme: (d: Deneme) => void
  canli: boolean
  yazmaAcik: boolean
  onayGerek: boolean
  onay: string
  onOnay: (x: string) => void
  onAyar: (a: NetsisAyar) => void
}) {
  const { ayar, sunucu, deneme, canli } = props
  const [adlar, setAdlar] = useState<string[]>([])
  const [mesgul, setMesgul] = useState(false)
  // Öneriler yalnızca kolaylık içindir; alınamazsa ad yine elle yazılır.
  useEffect(() => {
    if (sunucu.servis) netsisVeritabanlari().then(setAdlar, () => undefined)
  }, [sunucu.servis])
  const dene = async () => {
    const yazilan = ayar.sirket.trim()
    setMesgul(true)
    try {
      props.onDeneme({ yazilan, bilgi: await netsisVeritabani(yazilan) })
    } catch (e) {
      props.onDeneme({ yazilan, hata: hataMetni(e) })
    } finally {
      setMesgul(false)
    }
  }
  const b = deneme?.bilgi
  return (
    <>
      <section className="netsis-panel">
        <h3>Aktarım veritabanı</h3>
        <p className="netsis-alt">Fatura ve tahsilatlar bu Netsis veritabanına yazılır. Yeni yıla geçince adı buradan değiştirin.</p>
        <form
          className="yonetim-satir"
          onSubmit={(e) => {
            e.preventDefault()
            void dene()
          }}
        >
          <div className="netsis-alan">
            <label htmlFor="netsisVt">Veritabanı adı</label>
            <input id="netsisVt" list="netsisVtler" value={ayar.sirket} spellCheck={false} autoComplete="off" onChange={(e) => props.onAyar({ ...ayar, sirket: e.target.value, otomatikAktar: false })} />
          </div>
          <button className="btn btn-secondary" type="submit" disabled={mesgul || !VERITABANI_ADI.test(ayar.sirket.trim())}>{mesgul ? 'Deneniyor…' : 'Bağlantıyı dene'}</button>
        </form>
        <datalist id="netsisVtler">{adlar.map((x) => <option key={x} value={x} />)}</datalist>
        {!sunucu.servis ? <div className="netsis-bildirim sorun">Netsis servisine ulaşılamadı. Servis açılmadan veritabanı değiştirilemez.</div> : null}
        {deneme?.hata ? <div className="netsis-bildirim sorun" role="alert">{deneme.hata}</div> : null}
        {b ? (
          <div className={`netsis-bildirim ${b.eksikYetki.length > 0 ? 'uyari' : 'tamam'}`} role="status">
            {b.ad} açıldı: {b.kasaSayisi} kasa, {b.sonFatura ? `son fatura ${formatDateTr(b.sonFatura)}` : 'henüz fatura yok'}.{' '}
            {b.eksikYetki.length > 0 ? `Netsis kullanıcısının yazma yetkisi eksik, aktarım yapılamaz: ${b.eksikYetki.join(', ')}.` : 'Netsis kullanıcısının yazma yetkisi var.'}
          </div>
        ) : null}
        {canli && VERITABANI_ADI.test(ayar.sirket.trim()) ? (
          props.yazmaAcik ? (
            <div className="netsis-canli">Canlı şirket. Aktarılan belgeler gerçek muhasebeye yazılır.</div>
          ) : (
            <div className="netsis-bildirim uyari">Adı TEST ile başlamadığı için canlı şirket sayılır. Bu sunucuda canlıya yazma kapalı: belgeler kontrol edilir ama aktarılamaz.</div>
          )
        ) : null}
        <p className="netsis-alt yonetim-not">{sunucu.sunucu ? `SQL sunucusu ${sunucu.sunucu}. ` : ''}Sunucu adresi, kullanıcı ve şifre güvenlik için ekranda değil, kurulumdaki ayar dosyasındadır.</p>
      </section>

      <section className="netsis-panel">
        <h3>Bakiye ve cari arama veritabanı</h3>
        <p className="netsis-alt">Bayi bakiyeleri ve cari arama buradan okunur, hiçbir şey yazılmaz. Aktarım test şirketindeyken bakiyeleri canlıdan okumak için ayrı tutulur.</p>
        <div className="yonetim-satir">
          <div className="netsis-alan">
            <label htmlFor="cariVt">Veritabanı adı</label>
            <input id="cariVt" list="netsisVtler" value={ayar.cariVeritabani ?? ''} placeholder={sunucu.cariVarsayilan} spellCheck={false} autoComplete="off" onChange={(e) => props.onAyar({ ...ayar, cariVeritabani: e.target.value })} />
          </div>
        </div>
        <p className="netsis-alt">{ayar.cariVeritabani?.trim() ? 'Kaydederken denenir; açılmazsa kaydedilmez.' : `Boş: kurulumdaki ${sunucu.cariVarsayilan || 'veritabanı'} kullanılıyor.`}</p>
      </section>

      <section className="netsis-panel">
        <h3>Otomatik aktarım</h3>
        <label className="netsis-onay-kutu">
          <input type="checkbox" checked={ayar.otomatikAktar === true} disabled={!props.yazmaAcik} onChange={(e) => props.onAyar({ ...ayar, otomatikAktar: e.target.checked })} />
          <span>
            Hesap kapanınca kendiliğinden aktar
            <span className="netsis-alt">Yalnızca hatası ve uyarısı olmayan, torbası tutan pozisyon aktarılır. Diğerleri aktarım ekranında bekler. Veritabanı değişince kapanır.</span>
          </span>
        </label>
        {props.onayGerek ? (
          <div className="netsis-onay-sirket">
            <div className="netsis-canli">Hesap kapanınca belgeler sorulmadan gerçek muhasebeye yazılır.</div>
            <label htmlFor="otomatikOnay">Onaylamak için veritabanı adını yazın: {ayar.sirket}</label>
            <input id="otomatikOnay" value={props.onay} onChange={(e) => props.onOnay(e.target.value)} autoComplete="off" />
          </div>
        ) : null}
      </section>
    </>
  )
}

function DepoAlanlari(props: { ad: string; deger: SubeAyari | undefined; kasalar: Tanim[] | null; onDegis: (x: Partial<SubeAyari>) => void }) {
  const { deger, kasalar } = props
  const v = (k: keyof SubeAyari) => String(deger?.[k] ?? '')
  const alan = (k: keyof SubeAyari, baslik: string, aciklama?: string) => {
    const eksik = !!deger && ZORUNLU_ALANLAR.includes(k) && v(k).trim() === ''
    return (
      <div className={`netsis-alan ${eksik ? 'eksik' : ''}`}>
        <label htmlFor={`depo-${k}`}>{baslik}</label>
        <input id={`depo-${k}`} value={v(k)} aria-invalid={eksik} aria-describedby={`depo-${k}-not`} onChange={(e) => props.onDegis({ [k]: e.target.value } as Partial<SubeAyari>)} />
        <span id={`depo-${k}-not`} className="netsis-alt">{eksik ? 'Bu alan zorunlu.' : aciklama}</span>
      </div>
    )
  }
  const kasaSubesi = v('kasaSubesi') || v('sube')
  const secili = kasalar?.find((k) => k.kod === v('kasa') && String(k.sube ?? '') === kasaSubesi)
  return (
    <>
      {deger ? null : <div className="netsis-bildirim uyari">{props.ad} deposunun ayarı girilmemiş; bu deponun belgeleri aktarılamaz.</div>}
      <fieldset>
        <legend>{props.ad} kasası</legend>
        {kasalar ? (
          <div className="netsis-form tek">
            <div className={`netsis-alan ${secili || !deger ? '' : 'eksik'}`}>
              <label htmlFor="depo-kasa">Kasa</label>
              <select
                id="depo-kasa"
                value={secili ? `${secili.kod}|${secili.sube ?? ''}` : ''}
                onChange={(e) => {
                  const [kasa, sube] = e.target.value.split('|')
                  props.onDegis({ kasa, ...(sube ? { kasaSubesi: Number(sube) } : {}) })
                }}
              >
                {secili ? null : <option value="">{v('kasa') ? `${v('kasa')} (bu kasa Netsis'te bulunamadı)` : 'Kasa seçin'}</option>}
                {kasalar.map((k) => (
                  <option key={`${k.kod}|${k.sube ?? ''}`} value={`${k.kod}|${k.sube ?? ''}`}>{k.kod} {k.ad}{k.sube == null ? '' : ` (şube ${k.sube})`}</option>
                ))}
              </select>
              <span className="netsis-alt">Nakit fatura ve tahsilatlar bu kasaya girer.</span>
            </div>
          </div>
        ) : (
          <div className="netsis-form">
            {alan('kasa', 'Kasa kodu')}
            {alan('kasaSubesi', 'Kasa şubesi', 'Boşsa faturanın şubesi kullanılır.')}
          </div>
        )}
      </fieldset>
      <fieldset>
        <legend>Fatura</legend>
        <div className="netsis-form uc">
          {alan('sube', 'Şube no')}
          {alan('depo', 'Depo no')}
          {alan('proje', 'Proje kodu')}
        </div>
      </fieldset>
      <fieldset>
        <legend>Muhasebe hesapları</legend>
        <div className="netsis-form">
          {alan('satisHesabi', 'Satış')}
          {alan('kdvHesabi', 'Hesaplanan KDV')}
          {alan('ozelMatrahHesabi', 'Özel matrah KDV')}
          {alan('iskontoHesabi', 'İskonto', 'Boşsa iskontolu faturalar aktarılmaz.')}
          {alan('cariHesapOneki', 'Yeni müşteri hesabının başı', "Netsis'te olmayan müşteri açılırken kullanılır.")}
        </div>
      </fieldset>
    </>
  )
}

function Dogrulama(props: { tarih: string; depo: string; sirket: string; degisti: boolean }) {
  const [rapor, setRapor] = useState<string[] | null>(null)
  const [hata, setHata] = useState('')
  const [mesgul, setMesgul] = useState(false)
  const hazir = !!props.tarih && !!props.depo && !props.degisti
  return (
    <>
      <h3>Kayıt doğrulama</h3>
      <p className="netsis-ozet">
        Seçili günden örnek belgeleri {props.sirket} şirketine yazar, Netsis'te elle girilmiş benzer kayıtlarla karşılaştırır ve hepsini geri alır. Netsis'te kayıt kalmaz. İlk kurulumda ve hesap kodları değişince çalıştırın.
      </p>
      <button
        className="btn btn-secondary"
        type="button"
        disabled={!hazir || mesgul}
        onClick={async () => {
          setMesgul(true)
          setHata('')
          try {
            setRapor(await netsisDogrula(props.tarih, props.depo))
          } catch (e) {
            setHata(hataMetni(e))
          } finally {
            setMesgul(false)
          }
        }}
      >
        {mesgul ? 'Karşılaştırılıyor…' : props.tarih && props.depo ? `${formatDateTr(props.tarih)} ${depotLabel(props.depo)} ile karşılaştır` : 'Karşılaştır'}
      </button>
      {!hazir ? <p className="netsis-alt">{props.degisti ? 'Önce değişiklikleri kaydedin.' : 'Önce aktarım ekranında tarih ve depo seçin.'}</p> : null}
      {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : null}
      {rapor ? (
        <>
          <p className="netsis-ozet">Farkların hepsi hata değildir; raporu muhasebeyle birlikte inceleyin.</p>
          <pre className="netsis-rapor">{rapor.join('\n')}</pre>
        </>
      ) : null}
    </>
  )
}
