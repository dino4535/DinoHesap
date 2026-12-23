import { useCallback, useEffect, useMemo, useState } from 'react'
import { netsisDurum, netsisKontrol, netsisSatirlar, type GunDurumu, type KontrolSatiri, type PozisyonDurumu } from '../data/netsis'
import { formatDateTimeTr, formatDateTr, formatMoney } from '../domain/format'
import { HESAP_ADI, pozisyonSonucu, type SonucTuru } from '../domain/netsisDurum'
import { Modal } from './Modal'
import { NetsisAyarModal } from './NetsisAyarModal'

const DEPO_ADI: Record<string, string> = { DIST2F: 'Manisa', DIST2K: 'İzmir', DIST28: 'Salihli' }
const SATIR_DURUMU: Record<KontrolSatiri['durum'], { ad: string; tur: SonucTuru }> = {
  Hata: { ad: 'Aktarılamaz', tur: 'sorun' },
  Uyari: { ad: 'Uyarı', tur: 'uyari' },
  Hazir: { ad: 'Hazır', tur: 'hazir' },
  Aktarilmis: { ad: "Netsis'te kayıtlı", tur: 'aktarilmis' },
  Haric: { ad: 'Yazılmaz', tur: 'bekliyor' },
  Iptal: { ad: 'İptal', tur: 'bekliyor' },
}
const SATIR_SIRASI = Object.keys(SATIR_DURUMU) as Array<KontrolSatiri['durum']>
const TUR_ADI = { fatura: 'Fatura', tahsilat: 'Tahsilat', duzeltme: 'Düzeltme' }

const Rozet = (p: { tur: SonucTuru; metin: string }) => <span className={`netsis-rozet ${p.tur}`}>{p.metin}</span>
const hataMetni = (e: unknown) => (e instanceof Error ? e.message : 'Beklenmeyen hata')

export function NetsisPage(props: {
  yonetici: boolean
  tarih: string
  depo: string
  tarihler: string[]
  depolar: string[]
  onTarih: (x: string) => void
  onDepo: (x: string) => void
  onPozisyon: (kod: string) => void
}) {
  const { tarih, depo } = props
  const anahtar = tarih && depo ? `${tarih}|${depo}` : ''
  const [veri, setVeri] = useState<{ anahtar: string; gun: GunDurumu } | null>(null)
  const [hata, setHata] = useState('')
  const [kontrolde, setKontrolde] = useState(false)
  const [ayarAcik, setAyarAcik] = useState(false)
  const [incelenen, setIncelenen] = useState<PozisyonDurumu | null>(null)
  const gun = veri?.anahtar === anahtar ? veri.gun : null

  const oku = useCallback(async () => {
    if (!anahtar) return
    try {
      const g = await netsisDurum(tarih, depo)
      setVeri({ anahtar, gun: g })
      setHata('')
    } catch (e) {
      setHata(hataMetni(e))
    }
  }, [anahtar, tarih, depo])

  useEffect(() => {
    void oku()
  }, [oku])

  const kontrol = async () => {
    setKontrolde(true)
    setHata('')
    try {
      setVeri({ anahtar, gun: await netsisKontrol(tarih, depo) })
    } catch (e) {
      setHata(hataMetni(e))
    } finally {
      setKontrolde(false)
    }
  }

  const ozet = useMemo(() => {
    const l = (gun?.pozisyonlar ?? []).map((p) => ({ p, s: pozisyonSonucu(p) }))
    const say = (...t: SonucTuru[]) => l.filter((x) => t.includes(x.s.tur)).length
    const son = l.map((x) => x.p.kontrol?.zaman ?? '').sort().at(-1)
    return { l, hazir: say('hazir', 'uyari'), sorun: say('sorun'), bekliyor: say('bekliyor'), aktarilmis: say('aktarilmis'), kontrolsuz: say('yok', 'eski'), kasa: l.reduce((t, x) => t + (x.p.kontrol?.kasayaYazilacak ?? 0), 0), son }
  }, [gun])

  return (
    <>
      <div className="upload-section netsis-secim">
        <div>
          <label htmlFor="netsisTarih">Tarih</label>
          <select id="netsisTarih" value={tarih} onChange={(e) => props.onTarih(e.target.value)}>
            <option value="">Seçiniz</option>
            {props.tarihler.map((d) => (
              <option key={d} value={d}>{formatDateTr(d)}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="netsisDepo">Depo</label>
          <select id="netsisDepo" value={depo} onChange={(e) => props.onDepo(e.target.value)} disabled={!tarih}>
            <option value="">Seçiniz</option>
            {props.depolar.map((d) => (
              <option key={d} value={d}>{DEPO_ADI[d] ?? d}</option>
            ))}
          </select>
        </div>
        <button className="btn btn-primary" type="button" onClick={kontrol} disabled={!anahtar || kontrolde}>
          {kontrolde ? 'Kontrol ediliyor…' : 'Netsis ile kontrol et'}
        </button>
        <div className="netsis-sirket">
          <span>{gun ? `Şirket: ${gun.sirket}` : ''}</span>
          {props.yonetici ? (
            <button className="btn btn-secondary" type="button" onClick={() => setAyarAcik(true)}>
              Netsis ayarları
            </button>
          ) : null}
        </div>
      </div>

      {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : null}
      {gun?.uyarilar.map((u) => (
        <div key={u} className="netsis-bildirim uyari">{u}</div>
      ))}

      {!anahtar ? (
        <p className="netsis-bos">Önce tarih ve depo seçin.</p>
      ) : gun ? (
        <>
          <p className="netsis-ozet">
            <strong>{ozet.hazir} pozisyon hazır</strong>
            {ozet.sorun > 0 ? `, ${ozet.sorun} pozisyonda sorun var` : ''}
            {ozet.bekliyor > 0 ? `, ${ozet.bekliyor} pozisyonun hesabı kapanmadı` : ''}
            {ozet.aktarilmis > 0 ? `, ${ozet.aktarilmis} pozisyon Netsis'te kayıtlı` : ''}
            {ozet.kontrolsuz > 0 ? `, ${ozet.kontrolsuz} pozisyon kontrol bekliyor` : ''}.
            {ozet.son ? ` Son kontrol: ${formatDateTimeTr(ozet.son)}.` : ''} Bu sürüm yalnızca kontrol eder, Netsis'e kayıt yazmaz.
          </p>
          <div className="table-section">
            <div className="table-wrapper">
              <table className="netsis-tablo">
                <thead>
                  <tr>
                    <th>Pozisyon</th>
                    <th>Hesap</th>
                    <th className="td-num">Torba</th>
                    <th className="td-num">Kasaya yazılacak</th>
                    <th>Durum</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {ozet.l.length === 0 ? (
                    <tr>
                      <td colSpan={6}>Bu gün ve depo için yüklenmiş dosya yok.</td>
                    </tr>
                  ) : null}
                  {ozet.l.map(({ p, s }) => (
                    <tr key={p.kod}>
                      <td>
                        <strong>{p.kod}</strong>
                        <div className="netsis-alt">{p.ad}</div>
                        <div className="netsis-alt">{p.faturaSayisi} fatura, {p.tahsilatSayisi} tahsilat</div>
                      </td>
                      <td>{p.hesap ? HESAP_ADI[p.hesap] : 'Bekliyor'}</td>
                      <td className="td-num">{p.torba == null ? '-' : formatMoney(p.torba)}</td>
                      <td className="td-num">{p.kontrol ? formatMoney(p.kontrol.kasayaYazilacak) : '-'}</td>
                      <td>
                        <Rozet {...s} />
                        {p.kontrol?.guncel ? p.kontrol.sorunlar.map((x) => <div key={x} className="netsis-alt">{x}</div>) : null}
                      </td>
                      <td className="netsis-islem">
                        {s.tur === 'bekliyor' ? (
                          <button className="btn btn-secondary" type="button" onClick={() => props.onPozisyon(p.kod)}>
                            Hesabı kapat
                          </button>
                        ) : null}
                        {p.kontrol ? (
                          <button className="btn btn-secondary" type="button" onClick={() => setIncelenen(p)}>
                            İncele
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
                {ozet.l.length > 0 ? (
                  <tfoot>
                    <tr>
                      <td colSpan={3}>Toplam</td>
                      <td className="td-num">{formatMoney(ozet.kasa)}</td>
                      <td colSpan={2}>
                        {ozet.l.reduce((t, x) => t + x.p.faturaSayisi, 0)} fatura, {ozet.l.reduce((t, x) => t + x.p.tahsilatSayisi, 0)} tahsilat
                      </td>
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
          </div>
        </>
      ) : hata ? null : (
        <p className="netsis-bos">Yükleniyor…</p>
      )}

      {incelenen ? <Satirlar key={incelenen.kod} tarih={tarih} depo={depo} pozisyon={incelenen} onKapat={() => setIncelenen(null)} /> : null}
      {ayarAcik ? (
        <NetsisAyarModal
          onKapat={(degisti) => {
            setAyarAcik(false)
            if (degisti) void oku()
          }}
        />
      ) : null}
    </>
  )
}

function Satirlar(props: { tarih: string; depo: string; pozisyon: PozisyonDurumu; onKapat: () => void }) {
  const { tarih, depo, pozisyon } = props
  const [satirlar, setSatirlar] = useState<KontrolSatiri[] | null>(null)
  const [hata, setHata] = useState('')
  const [secim, setSecim] = useState<KontrolSatiri['durum'] | null>(null)
  useEffect(() => {
    netsisSatirlar(tarih, depo, pozisyon.kod).then(setSatirlar, (e) => setHata(hataMetni(e)))
  }, [tarih, depo, pozisyon.kod])

  const k = pozisyon.kontrol!
  const sayi = (d: KontrolSatiri['durum']) => k.durumlar[d] ?? 0
  const gorunen = (satirlar ?? []).filter((s) => !secim || s.durum === secim).sort((a, b) => SATIR_SIRASI.indexOf(a.durum) - SATIR_SIRASI.indexOf(b.durum))

  return (
    <Modal title={`${pozisyon.kod}: Netsis kontrolü`} open onClose={props.onKapat} size="wide">
      <p className="netsis-ozet">
        Kasaya yazılacak <strong>{formatMoney(k.kasayaYazilacak)}</strong>
        {pozisyon.torba == null ? '' : `, torba ${formatMoney(pozisyon.torba)}`}
        {k.kasaNet !== k.kasayaYazilacak ? `, temsilci açığı ve fazlasından sonra kasadaki net artış ${formatMoney(k.kasaNet)}` : ''}.
        {k.alinmayan > 0 ? ` ${k.alinmayan} kayıt kapanmış başka bir hesaba ait olduğu için burada yok.` : ''}
      </p>
      <div className="queue-filters">
        <button className={`queue-chip ${secim ? '' : 'active'}`} type="button" onClick={() => setSecim(null)}>
          Tümü {Object.values(k.durumlar).reduce((a, b) => a + b, 0)}
        </button>
        {SATIR_SIRASI.filter(sayi).map((d) => (
          <button key={d} className={`queue-chip ${secim === d ? 'active' : ''}`} type="button" onClick={() => setSecim(d)}>
            {SATIR_DURUMU[d].ad} {sayi(d)}
          </button>
        ))}
      </div>
      {hata ? <div className="netsis-bildirim sorun">{hata}</div> : null}
      <div className="netsis-satirlar">
        <table className="mini-table">
          <thead>
            <tr>
              <th>Tür</th>
              <th>Belge no</th>
              <th>Cari</th>
              <th>İşlem</th>
              <th className="td-num">Tutar</th>
              <th className="td-num">Kasa</th>
              <th>Durum</th>
            </tr>
          </thead>
          <tbody>
            {!satirlar && !hata ? (
              <tr>
                <td colSpan={7}>Yükleniyor…</td>
              </tr>
            ) : null}
            {gorunen.map((s, i) => (
              <tr key={`${s.tur}|${s.belgeNo ?? ''}|${s.cariKod ?? ''}|${i}`}>
                <td>{TUR_ADI[s.tur]}</td>
                <td>{s.belgeNo ?? '-'}</td>
                <td>
                  {s.cariKod ?? '-'}
                  <div className="netsis-alt">{s.cariAd}</div>
                </td>
                <td>
                  {s.islem}
                  {s.odemeTipi ? <div className="netsis-alt">Ödeme tipi: {s.odemeTipi}</div> : null}
                </td>
                <td className="td-num">{formatMoney(s.tutar)}</td>
                <td className="td-num">{s.kasa ? formatMoney(s.kasa) : '-'}</td>
                <td className="netsis-mesaj">
                  <Rozet tur={SATIR_DURUMU[s.durum].tur} metin={SATIR_DURUMU[s.durum].ad} />
                  {s.degisiklik ? <div className="netsis-alt">{s.degisiklik}</div> : null}
                  {s.mesaj ? <div className="netsis-alt">{s.mesaj}</div> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  )
}
