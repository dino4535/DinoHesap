# Nakit takibi, Loomis, Netsis kasa karşılaştırması ve iptal faturalar

**Amaç:** (1) Kapanan hesaplardan her gün depoya giren nakdi gün ve temsilci bazında görmek, (2) seçilenleri "Loomis'e gönderildi" diye işaretlemek, (3) depoda olması gereken nakdi gün gün Netsis kasa bakiyesiyle karşılaştırmak, (4) iptal faturaları e-Fatura / e-Arşiv diye ayırıp tarih seçerek Excel'e almak.

## Kararlar (kullanıcı, 24.12.2026)
- `D` serisi e-Fatura; `I`, `S`, `M` serileri (İzmir, Salihli, Manisa) e-Arşiv. Beş gerçek dosyada 3.814 müşterinin hiçbiri iki seriyi birden kullanmıyor. Başka biçimdeki numara "Belirsiz" görünür, tahmin edilmez.
- (29.12.2026) İptal ekranında **yalnızca e-Faturalar** tutulur. Durum elle eklenir: iade kesildi ya da GİB üzerinden iptal edildi. 
- **e-Logo sorgusu** (`server/src/elogo.ts`): satış dosyasında ETTN olmadığı için faturadan değil, e-Logo'nun iptal listesinden gidilir. `GetDocumentList` (`EINVOICE`, `OPTYPE=1`, `DATEBY=2`, `KEPCANCELLED=1`) ETTN ve nedeni verir (1 KEP, 2 noter, 3 GİB Portal), `GetDocumentStatus` ETTN'nin fatura numarasını (`ElementId`) verir. Listede olmayan fatura "İptal kaydı yok" sayılır. Servis tek sorguda en çok 30 gün verir (belgede yazmıyor, 29.12.2026'da görüldü); uzun aralık parçalanır.
- Temsilcinin o günkü nakdinin **tamamı** gönderilir; kısmi gönderim yok.
- Loomis'e giden paranın Netsis kasasından çıkışını **muhasebe** girer. Uygulama Netsis'e bir şey yazmaz, yalnızca okur ve karşılaştırır.
- Nakit Takibi ekranını yalnızca **Admin ve Planlama/Muhasebe** görür ve kullanır. İptal Faturalar, Gün Sonu Raporu'nu görebilen herkese açıktır (temsilciye kapalı).

## Genel kısıtlar
- Netsis'e **yazılmaz**. Gerçek SQL sunucularına bağlanılmaz; testler yalnızca `(localdb)\MSSQLLocalDB` üzerinde geçici veritabanlarıyla (`server/test/yerelDb.mjs`, `yerelSunucu.mjs`). `(localdb)\DinoHesap` örneği kullanıcının canlı uygulamasıdır, açılmaz. `.env` ve `yerel-ayar.txt` okunmaz.
- LocalDB SQL Server 2014: `OPENJSON`, `STRING_SPLIT`, `STRING_AGG`, `CREATE OR ALTER`, `DROP ... IF EXISTS` yok. SQL değişken ve parametre adları büyük/küçük harf duyarsızdır; `@P0`, `@p1` gibi adlar ODBC sürücüsünün kendi adlarıyla çakışır, `@Poz0` gibi adlar kullanılır.
- Ekran dili sade Türkçe, kısa. Mevcut `netsis-*` ve `yonetim-*` sınıfları ve bileşenleri kullanılır; yeni kitaplık eklenmez.
- Gerçek müşteri verisi koda, teste ya da çıktıya girmez.

## Tanımlar
- **Nakit** (pozisyon, gün) = `Mutabakat.EnteredAmount − ISNULL(BankDepositAmount, 0)`; yalnızca `Status = 'COMPLETED'` hesaplarda. **Banka** = `ISNULL(BankDepositAmount, 0)`.
- **Başlangıç** (depo): `NakitBaslangic(Tarih, Tutar)`; o günün **başında** depoda bulunan nakit. Yoksa 0'dan ve ilk kapanan hesaptan başlanır, ekranda söylenir.
- **Depodaki nakit** (gün sonu) = başlangıç tutarı + başlangıç gününden o güne kadarki nakitler − gönderim tarihi başlangıç günü ile o gün arasında olan geçerli Loomis gönderimleri. Gönderilen para başlangıçtan önceki bir günün nakdi olsa da düşülür (başlangıç tutarının içindedir).
- **Netsis kasa bakiyesi** (gün sonu) = o güne kadarki `TBLKASA` girişleri (`IO='G'`) − çıkışları (`IO='C'`) + kasa kartındaki devir (`TBLKASAMAS.KSSONDEV_T`), deponun kasa kodunda (`NetsisAyar.depolar[depo].kasa`), `NetsisAyar.sirket` veritabanında. Devir, `KSSONDEV_D` gününün başındaki bakiyedir: ondan önceki hareketler devrin içinde sayılır, önceki günlerin bakiyesi geriye doğru hesaplanır (kullanıcı, 29.12.2026).
- **Şubeler karışmaz** (kullanıcı, 29.12.2026): her deponun Netsis kasası ayrıdır, iki depoya aynı kasa kaydedilemez; Loomis'e her şube kendi nakdini gönderir, ekranda şubelerin tutarları tek toplamda birleştirilmez.
- **Fark** = Netsis kasa bakiyesi − depodaki nakit.
- Farkın nedeni iki parçada gösterilir. **Giriş farkı** = Netsis girişi − (nakit + banka): bütün torba kasaya girdiği için bankaya yatan da Netsis'te önce kasaya girer; fark aktarılmayan hesaptan doğar. **Çıkış farkı** = Netsis çıkışı − (banka + Loomis): muhasebenin henüz girmediği banka yatırma ve Loomis çıkışından doğar.

## Tablolar (`server/src/schema.ts`, kuruldu)
`NakitBaslangic`, `LoomisGonderim`, `LoomisGonderimSatir`. Bir pozisyonun bir günü en çok bir **geçerli** gönderimde olabilir (süzgeçli tekil dizin, `Iptal = 0`).

## Kilitler
Nakdi geçerli bir Loomis gönderiminde olan hesap yeniden açılamaz, pozisyonu/günü/dosyası silinemez (409, "önce gönderimi geri alın"). Gönderim kaydı, hesabı açma ve silme aynı uygulama kilidini (`KILIT_SQL`) alır.

## Uçlar
Hata cevabı düz metin (Türkçe), başarılı cevap `{ ok: true, ... }`. Tarihler `YYYY-MM-DD`. Tipler ve istemci çağrıları: `src/data/nakit.ts`, `src/data/iptal.ts` (**sözleşme budur**).

| Uç | Not |
|---|---|
| `GET /api/nakit?bas&bit&depot` | `depot` boşsa bütün depolar; en çok 92 gün. Açık hesapların satırı da gelir (`nakit: null`) |
| `GET /api/nakit/loomis?bas&bit&depot` | gönderim tarihine göre, geri alınanlar dahil, en yenisi üstte |
| `POST /api/nakit/loomis` | gövde `{ depo, tarih, fisNo, aciklama, satirlar: [{ tarih, pozisyon, tutar }] }`; `tutar` kullanıcının gördüğü tutardır, değişmişse 409 |
| `POST /api/nakit/loomis/:id/geri-al` | `{ neden }`, en az 5 karakter |
| `GET /api/nakit/baslangic`, `PUT /api/nakit/baslangic` | `{ depo, tarih, tutar }` |
| `GET /api/nakit/kasa?bas&bit&depot` | depo zorunlu, en çok 92 gün. Netsis'e ulaşılamazsa 200 döner, `netsis.durum = 'hata'` ve depo tarafı yine dolu |
| `GET /api/iptal-faturalar?bas&bit&depot&durum` | en çok 366 gün; `durum`: `YOK`, `IADE_KESILDI`, `GIB_IPTAL` |
| `POST /api/iptal-faturalar/durum` | `{ faturaNo, durum }`; `durum: null` kaldırır. Yalnızca Admin ve Planlama/Muhasebe |
| `POST /api/iptal-faturalar/elogo` | `{ bas, bit, depot }`; sorar, `IptalFaturaElogo` tablosuna yazar, güncel listeyi döner. Yalnızca Admin ve Planlama/Muhasebe |
| `GET /api/iptal-faturalar/excel?...` | aynı süzgeç, `.xlsx` |
| C# `GET /kasa?sirket&kasa&bas&bit` | `{ kasaAdi, onceki, gunler: [{ tarih, giris, cikis }], digerHareket, devirTarihi, devirTutari }` |

## Görevler
Her görev önce testini yazar, kırmızı görür, sonra yeşile çevirir. Ajanlar commit atmaz.

1. **Sunucu, nakit** (`server/src/nakit.ts`, `nakitUclar.ts`, `kilit.ts`, `veriSil.ts`, `server/test/nakit.test.ts`)
2. **Netsis servisi, kasa** (`aktarim/src/**`, `aktarim/tests/**`)
3. **İptal faturalar, uçtan uca** (`server/src/iptalFatura.ts`, `iptalUclar.ts`, `xlsx.ts`, testleri; `src/components/IptalPage.tsx`, `src/iptal.css`)
4. **Nakit Takibi ekranı** (`src/components/Nakit*.tsx`, `src/domain/nakit.ts` ve testi, `src/nakit.css`, `VeriSilme.tsx` rozeti)
5. **Birleştirme:** önizlemede deneme, bağımsız gözden geçirme, bütün testler.

## Gözden geçirme odağı
1. İki kullanıcı aynı temsilciyi aynı anda gönderir → biri 409 alır, para iki kez düşmez.
2. Gönderimden hemen önce hesap yeniden açılır ya da tutarı değişir → gönderim reddedilir.
3. Bir gün ve depoda hiç hesap yokken Loomis alımı olur (hafta sonu) → bakiye yine düşer.
4. Başlangıç tarihi ileri alınır → eski günler bakiyeye girmez, iki kez sayılmaz.
5. Netsis servisi kapalıyken ekran açılır → depo tarafı görünür, Netsis sütunu "alınamadı" der; 0 göstermez.
