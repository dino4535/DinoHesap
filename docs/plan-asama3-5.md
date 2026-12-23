# Dino Hesap aşama 3–5: uygulama planı

> Uygulama yöntemi: superpowers:executing-plans (bu oturumda, dal `asama-3-5`). Tasarım: `../DinoAktarim/docs/tek-uygulama-tasarimi.md`

**Hedef:** Hesabı kapanan pozisyonun belgelerini Netsis'e yazmak, geri alabilmek, istenirse kendiliğinden yazmak; canlı şirkete geçişi ayrı bir sunucu onayına bağlamak.

**Yapı:** `aktarim` (C#) belge belge yazar ve her belgeyi akış halinde bildirir. Web sunucusu işi kuyruğa alır, her belgenin sonucunu saklar. Mükerrer denetimi belge kaydıyla aynı SQL işlemindedir; yarıda kalan iş güvenle yinelenir.

## Genel kısıtlar
- Geliştirme ve testler yalnızca LocalDB'de; gerçek Netsis'e bu planda **yazılmaz**.
- Adı TEST ile başlamayan şirkete yazmak için sunucuda hem `NETSIS_SIRKETLER` hem `NETSIS_CANLI_ONAY` içinde adı geçmelidir. İkisi de varsayılan olarak yalnızca TEST2026 / boş.
- Hesabı kapanmamış, torbası tutmayan ya da kontrolü yapılamayan pozisyon aktarılmaz.
- Uyarılı belge ancak kullanıcı ayrıca isterse yazılır; otomatik aktarımda hiç yazılmaz.
- Silmeden önce silinecek satırlar diske yedeklenir; yedek alınamazsa silinmez.

## Gözden geçirme odağı
1. Belge yazıldı ama cevabı kayboldu → yeniden denemede ikinci kez yazılmaz ve "bizim yazdığımız" olarak tanınır (görev 2).
2. Aynı pozisyona iki kez "Aktar" → ikincisi reddedilir (görev 2).
3. Aktarım sürerken hesap yeniden açılır, dosya silinir ya da yüklenir → reddedilir (görev 2).
4. Başka programın yazdığı fatura "geri al" ile silinmez (görev 1–2).
5. Sunucu aktarım ortasında kapanır → iş "yarıda kaldı" olur, sonsuza dek "sürüyor" görünmez (görev 2).

### Görev 1: Servis (`aktarim/`)
- `SqlOturum.KasaCikisYaz(NetsisTahsilat t, bool kaydet)`: TBLKASA `IO='C'`, `TIP='C'`, anahtar `06CC…`; cari borç; fiş tipi `E`, personel hesabı borç, kasa hesabı alacak. Aynı fiş no + cari + gün varsa `ZatenKayitliHatasi`.
- `SqlOturum.KasaCikisDogrula(t)`: Netsis'in kendi çıkış kayıtlarıyla karşılaştırır, geri alır.
- `AktarimIsi.Calistir(istek, oturum, ayarlar, bildir, iptal)`: tek pozisyon; sıra: faturalar, tahsilatlar, düzeltmeler. Her belge için `basliyor` ve `sonuc`, sonda `bitti` ya da `hata` olayı.
- `GeriAl.Calistir(istek, oturum, yedekKlasoru, bildir)`: düzeltme → tahsilat → fatura sırasıyla.
- Uçlar: `POST /aktar`, `POST /gerial` (satır başına bir JSON), `POST /dogrula`. Canlı onayı yoksa 422.
- [ ] Testler: çıkış kaydı dengeli ve tek; üç tür belgeli pozisyon doğru yazılır; ikinci çalıştırma yeni kayıt açmaz; torba tutmazsa hiç yazmaz; uyarılı belge istenmedikçe atlanır; geri alınca satır sayıları eskiye döner; başkasının faturası silinmez; canlı şirket reddedilir.

### Görev 2: Web sunucusu (`server/src/aktarim.ts`)
- Tablolar: `NetsisAktarim` (iş), `NetsisAktarimBelge` (belge; anahtar şirket + tarih + depo + pozisyon + tür + belge no + cari).
- `aktarimBaslat`, `aktarimCalistir`, `geriAl`, `yaridaKalanlariIsaretle`; uçlar `POST /api/netsis/aktar`, `POST /api/netsis/gerial`, `POST /api/netsis/dogrula`; `durum` cevabına `aktarim` alanı.
- Kilit: aktarımı süren ya da belgesi yazılmış pozisyonda yeniden açma, dosya ve gün silme 409.
- [ ] Testler: gözden geçirme odağındaki beş madde; yetkiler; canlı şirkette adın yazılması.

### Görev 3: Ekran
- Pozisyon seçimi, "Seçilenleri aktar", onay penceresi (şirket, belge sayısı, kasa toplamı, uyarılılar kutusu; canlıda şirket adını yazma), ilerleme, belge sonuçları, "Aktarımı geri al" (yönetici, gerekçe), "Kayıtları Netsis ile doğrula".
- [ ] Durum fonksiyonu testleri; ekranda deneme.

### Görev 4: Otomatik aktarım
- Ayar `otomatikAktar` (varsayılan kapalı). Hesap kapanınca kontrol temizse (hata ve uyarı yok, torba tutuyor) aktarım kuyruğa girer; değilse ekranda bekler.
- [ ] Test: temiz pozisyon kendiliğinden yazılır; uyarılı pozisyon yazılmaz; kapalıyken hiçbir şey yazılmaz.

### Görev 5: Bütün olarak
- Gerçek 21.12.2026 dosyası, geçici LocalDB Netsis'inde: bütün pozisyonlar kapatılır ve aktarılır; kasa toplamı 3.685.206,32, fişler dengeli, ikinci aktarım 0 yeni kayıt; geri alınca satır sayıları başa döner.
- Bağımsız gözden geçirme, bulguların düzeltilmesi, kullanım notları.
