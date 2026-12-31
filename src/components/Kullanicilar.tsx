import { useCallback, useEffect, useMemo, useState } from 'react'
import { createUserAsAdmin, deleteUserAsAdmin, fetchPositionRepresentatives, fetchPositions, fetchUsers, updateUserAsAdmin, type RoleCode, type ScreenPermissions, type UserRow } from '../data/api'
import { formatDateTr } from '../domain/format'
import { aranan } from '../domain/netsisDurum'
import { EKRANLAR, ROLLER, izinleriCoz, roleLabel } from '../domain/roller'
import { Modal } from './Modal'
import type { Bildir } from './YonetimPage'

const ekranlari = (u: UserRow) => u.roleCode === 'TEMSILCI' ? u.pozisyonlar.map((p) => `${p} hesabı`) : EKRANLAR.filter((e) => u.permissions[e.izin]).map((e) => e.ad)

const EN_KISA_SIFRE = 8

export function Kullanicilar(props: { userName: string; bildir: Bildir }) {
  const { userName, bildir } = props
  const [liste, setListe] = useState<UserRow[] | null>(null)
  const [hata, setHata] = useState('')
  const [ara, setAra] = useState('')
  const [acik, setAcik] = useState<UserRow | 'yeni' | null>(null)

  const oku = useCallback(async () => {
    const r = await fetchUsers({ userName }).catch((e: unknown) => ({ ok: false, users: [], message: e instanceof Error ? e.message : '' }))
    setHata(r.ok ? '' : r.message || 'Kullanıcı listesi alınamadı')
    if (r.ok) setListe(r.users)
  }, [userName])
  useEffect(() => {
    void oku()
  }, [oku])

  const gorunen = useMemo(() => (liste ?? []).filter((u) => aranan(ara, u.userName, roleLabel(u.roleCode), ekranlari(u).join(' '))), [liste, ara])
  const bitti = (mesaj: string) => {
    setAcik(null)
    bildir('success', mesaj)
    void oku()
  }

  return (
    <section className="netsis-panel netsis-liste">
      <div className="yonetim-baslik">
        <div>
          <h3>Kullanıcılar</h3>
          <p className="netsis-alt">{liste ? `${liste.length} kullanıcı, ${liste.filter((u) => u.isActive).length} aktif` : 'Yükleniyor…'}</p>
        </div>
        <input type="search" aria-label="Kullanıcı ara" placeholder="Ad, rol ya da ekran ara" value={ara} onChange={(e) => setAra(e.target.value)} />
        <button className="btn btn-primary" type="button" onClick={() => setAcik('yeni')}>Yeni kullanıcı</button>
      </div>
      {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : null}
      <div className="netsis-kaydir">
        <table className="netsis-tablo">
          <thead>
            <tr>
              <th>Kullanıcı</th>
              <th>Rol</th>
              <th>Açabildiği ekranlar</th>
              <th>Oluşturma</th>
              <th><span className="netsis-gizli">İşlem</span></th>
            </tr>
          </thead>
          <tbody>
            {liste && gorunen.length === 0 ? (
              <tr><td colSpan={5} className="netsis-bos-satir">Aramaya uyan kullanıcı yok.</td></tr>
            ) : null}
            {gorunen.map((u) => {
              const e = ekranlari(u)
              return (
                <tr key={u.userName} className={u.isActive ? '' : 'pasif'}>
                  <td>
                    <strong>{u.userName}</strong>
                    {u.userName === userName ? <span className="netsis-alt"> siz</span> : null}
                    {u.isActive ? null : <div className="netsis-alt">Pasif, giriş yapamaz</div>}
                  </td>
                  <td>{roleLabel(u.roleCode)}</td>
                  <td className="yonetim-ekranlar">{u.roleCode !== 'TEMSILCI' && e.length === EKRANLAR.length ? 'Bütün ekranlar' : e.join(', ') || 'Hiçbiri'}{u.permissions.canUserAdmin ? ' ve yönetim' : ''}</td>
                  <td>{formatDateTr(u.createdAt)}</td>
                  <td className="netsis-islem"><button className="btn btn-secondary" type="button" onClick={() => setAcik(u)}>Düzenle</button></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {acik ? <KullaniciPenceresi key={acik === 'yeni' ? '' : acik.userName} userName={userName} kisi={acik === 'yeni' ? null : acik} onKapat={() => setAcik(null)} onBitti={bitti} /> : null}
    </section>
  )
}

function KullaniciPenceresi(props: { userName: string; kisi: UserRow | null; onKapat: () => void; onBitti: (mesaj: string) => void }) {
  const { kisi, userName } = props
  // Kendi yetkisini kapatıp dışarıda kalmasın.
  const kendisi = kisi?.userName === userName
  const [ad, setAd] = useState(kisi?.userName ?? '')
  const [sifre, setSifre] = useState('')
  const [rol, setRol] = useState<RoleCode>(kisi?.roleCode ?? 'SHEF')
  const [izin, setIzin] = useState<ScreenPermissions>(kisi?.permissions ?? izinleriCoz('SHEF'))
  const [aktif, setAktif] = useState(kisi?.isActive ?? true)
  const [pozisyonlar, setPozisyonlar] = useState<string[]>(kisi?.pozisyonlar ?? [])
  const [silOnay, setSilOnay] = useState(false)
  const [mesgul, setMesgul] = useState(false)
  const [hata, setHata] = useState('')

  const calistir = async (is: () => Promise<{ ok: boolean; message?: string }>, mesaj: string) => {
    setMesgul(true)
    setHata('')
    const r = await is().catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : '' }))
    setMesgul(false)
    if (r.ok) props.onBitti(mesaj)
    else setHata(r.message || 'İşlem yapılamadı')
  }
  const kaydet = () => {
    const permissions = { ...izin, canUserAdmin: rol === 'ADMIN' }
    const a = ad.trim()
    return kisi
      ? calistir(() => updateUserAsAdmin({ userName, targetUserName: kisi.userName, roleCode: rol, isActive: aktif, permissions, pozisyonlar, password: sifre }), sifre ? `${kisi.userName} güncellendi, yeni şifresiyle girmesi gerekiyor` : `${kisi.userName} güncellendi`)
      : calistir(() => createUserAsAdmin({ userName, newUserName: a, password: sifre, roleCode: rol, permissions, pozisyonlar }), `${a} eklendi`)
  }

  return (
    <Modal title={kisi ? kisi.userName : 'Yeni kullanıcı'} open onClose={() => !mesgul && props.onKapat()}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void kaydet()
        }}
      >
        {kisi ? (
          <div className="netsis-alan">
            <label htmlFor="kullaniciSifre">Yeni şifre</label>
            <input id="kullaniciSifre" type="password" value={sifre} onChange={(e) => setSifre(e.target.value)} autoComplete="new-password" placeholder="Değişmeyecekse boş bırakın" />
            <span className="netsis-alt">En az {EN_KISA_SIFRE} karakter. Değişince {kendisi ? 'siz' : 'kullanıcı'} bütün cihazlarda yeniden giriş yapar.</span>
          </div>
        ) : (
          <div className="netsis-form">
            <div className="netsis-alan">
              <label htmlFor="kullaniciAd">Kullanıcı adı</label>
              <input id="kullaniciAd" value={ad} onChange={(e) => setAd(e.target.value)} autoComplete="off" autoFocus />
            </div>
            <div className="netsis-alan">
              <label htmlFor="kullaniciSifre">Şifre</label>
              <input id="kullaniciSifre" type="password" value={sifre} onChange={(e) => setSifre(e.target.value)} autoComplete="new-password" />
              <span className="netsis-alt">En az {EN_KISA_SIFRE} karakter</span>
            </div>
          </div>
        )}
        <fieldset className="yonetim-secim" disabled={kendisi}>
          <legend>Rol</legend>
          {ROLLER.map((r) => (
            <label key={r.kod} className={rol === r.kod ? 'secili' : ''}>
              <input
                type="radio"
                name="rol"
                checked={rol === r.kod}
                onChange={() => {
                  setRol(r.kod)
                  setIzin(izinleriCoz(r.kod))
                }}
              />
              <span>
                <strong>{r.ad}</strong>
                <span className="netsis-alt">{r.aciklama}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {rol === 'TEMSILCI' ? <PozisyonSecimi userName={userName} secili={pozisyonlar} onSecili={setPozisyonlar} /> : (
          <EkranSecimi rol={rol} izin={izin} onIzin={setIzin} />
        )}
        {kisi && !kendisi ? (
          <label className="netsis-onay-kutu">
            <input type="checkbox" checked={aktif} onChange={(e) => setAktif(e.target.checked)} />
            <span>
              Giriş yapabilir
              <span className="netsis-alt">İşareti kaldırırsanız kullanıcı silinmez, yalnızca giriş yapamaz.</span>
            </span>
          </label>
        ) : null}
        {kendisi ? <p className="netsis-alt">Kendi rolünüzü değiştiremezsiniz; başka bir admin değiştirebilir.</p> : null}
        {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : null}
        {silOnay && kisi ? (
          <div className="yonetim-onay">
            <p>{kisi.userName} kalıcı olarak silinsin mi?</p>
            <button className="btn btn-secondary" type="button" disabled={mesgul} onClick={() => setSilOnay(false)}>Vazgeç</button>
            <button className="btn btn-danger" type="button" disabled={mesgul} onClick={() => void calistir(() => deleteUserAsAdmin({ userName, targetUserName: kisi.userName }), `${kisi.userName} silindi`)}>Kullanıcıyı sil</button>
          </div>
        ) : (
          <div className="netsis-dugmeler">
            {kisi && !kendisi ? <button className="btn btn-secondary yonetim-sil" type="button" disabled={mesgul} onClick={() => setSilOnay(true)}>Sil</button> : null}
            <button className="btn btn-secondary" type="button" disabled={mesgul} onClick={props.onKapat}>Vazgeç</button>
            <button className="btn btn-primary" type="submit" disabled={mesgul || (rol !== 'TEMSILCI' && !EKRANLAR.some((e) => izin[e.izin])) || (!kisi && (!ad.trim() || !sifre)) || (sifre !== '' && sifre.length < EN_KISA_SIFRE) || (rol === 'TEMSILCI' && pozisyonlar.length === 0)}>{mesgul ? 'Kaydediliyor…' : kisi ? 'Kaydet' : 'Kullanıcıyı ekle'}</button>
          </div>
        )}
      </form>
    </Modal>
  )
}

/** Menüdeki her ekran ayrı açılır. Rol seçilince o rolün olağan ekranları işaretlenir, sonra tek tek değiştirilebilir. */
function EkranSecimi(props: { rol: RoleCode; izin: ScreenPermissions; onIzin: (x: ScreenPermissions) => void }) {
  const { rol, izin, onIzin } = props
  const adet = EKRANLAR.filter((e) => izin[e.izin]).length
  const hepsi = (acik: boolean) => onIzin({ ...izin, ...Object.fromEntries(EKRANLAR.map((e) => [e.izin, acik])) })
  return (
    <fieldset className="yonetim-izinler">
      <legend>Göreceği ekranlar</legend>
      <div className="yonetim-izin-ust">
        <span className="netsis-alt" role="status">{adet === 0 ? 'En az bir ekran seçin.' : `${EKRANLAR.length} ekrandan ${adet} tanesi seçili`}</span>
        <button className="netsis-baglanti" type="button" onClick={() => hepsi(adet < EKRANLAR.length)}>{adet < EKRANLAR.length ? 'Hepsini seç' : 'Hiçbirini seçme'}</button>
        <button className="netsis-baglanti" type="button" onClick={() => onIzin(izinleriCoz(rol))}>Rolün olağan ekranları</button>
      </div>
      {EKRANLAR.map((e) => (
        <label key={e.izin}>
          <input type="checkbox" checked={izin[e.izin]} onChange={(x) => onIzin({ ...izin, [e.izin]: x.target.checked })} />
          <span>
            {e.ad}
            {rol === 'SHEF' && e.salt ? <span className="netsis-alt">{e.salt}</span> : null}
          </span>
        </label>
      ))}
      <p className="netsis-alt">{rol === 'ADMIN' ? 'Yönetim ekranı Admin rolüyle birlikte gelir. ' : ''}Menü, kullanıcı bir sonraki girişinde değişir; kapatılan ekranın bilgisi hemen kesilir.</p>
    </fieldset>
  )
}

/** Temsilcinin girebileceği pozisyonlar; yanında o pozisyona tanımlı temsilcinin adı görünür. */
function PozisyonSecimi(props: { userName: string; secili: string[]; onSecili: (l: string[]) => void }) {
  const { userName, secili, onSecili } = props
  const [liste, setListe] = useState<Array<{ kod: string; temsilci: string }> | null>(null)
  const [hata, setHata] = useState('')
  const [ara, setAra] = useState('')
  useEffect(() => {
    Promise.all([fetchPositions(), fetchPositionRepresentatives({ userName })]).then(
      ([p, m]) => {
        if (!p.ok || !m.ok) return setHata(p.message || m.message || 'Pozisyonlar alınamadı')
        const ad = new Map(m.mappings.map((x) => [x.positionCode, x.representativeName]))
        const kodlar = Array.from(new Set([...p.positions.map((x) => x.code), ...ad.keys()])).sort((a, b) => a.localeCompare(b, 'tr'))
        setListe(kodlar.map((kod) => ({ kod, temsilci: ad.get(kod) ?? '' })))
      },
      (e: unknown) => setHata(e instanceof Error ? e.message : 'Pozisyonlar alınamadı'),
    )
  }, [userName])
  const gorunen = (liste ?? secili.map((kod) => ({ kod, temsilci: '' }))).filter((x) => secili.includes(x.kod) || aranan(ara, x.kod, x.temsilci))
  return (
    <fieldset className="yonetim-pozisyonlar">
      <legend>Hesabını gireceği pozisyon</legend>
      <p className="netsis-alt">Temsilci yalnızca seçtiğiniz pozisyonları görür. Hesabı girip onaya gönderir; Admin ya da Planlama/Muhasebe onaylayınca kapanır.</p>
      {hata ? <div className="netsis-bildirim sorun" role="alert">{hata}</div> : null}
      <input type="search" aria-label="Pozisyon ara" placeholder="Pozisyon ya da temsilci adı ara" value={ara} onChange={(e) => setAra(e.target.value)} />
      <div>
        {!liste && !hata ? <p className="netsis-alt">Yükleniyor…</p> : null}
        {gorunen.map((x) => (
          <label key={x.kod}>
            <input type="checkbox" checked={secili.includes(x.kod)} onChange={(e) => onSecili(e.target.checked ? [...secili, x.kod] : secili.filter((k) => k !== x.kod))} />
            <strong>{x.kod}</strong>
            <span>{x.temsilci || 'Temsilci tanımlı değil'}</span>
          </label>
        ))}
        {liste && gorunen.length === 0 ? <p className="netsis-alt">Aramaya uyan pozisyon yok.</p> : null}
      </div>
    </fieldset>
  )
}
