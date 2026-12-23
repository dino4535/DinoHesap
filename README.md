# Dino Hesap

Satış dosyasını (DIST…_SALES.json) yükleme, pozisyon hesabını kapatma ve Netsis'e aktarma için tek web uygulaması. Hesap Kapatma'nın 23.12.2026'daki kodundan türetildi; **kendi veritabanıyla** (`DinoHesap`) çalışır, eski `HesapKapatma` veritabanına bağlanmaz.

Tasarım: `../DinoAktarim/docs/tek-uygulama-tasarimi.md`, aşama 3–5 planı: `docs/plan-asama3-5.md`.

## Bu bilgisayarda çalıştırma
`DinoHesap-Baslat.bat` dosyasına çift tıklayın. İlk açılışta yönetici adı ve şifresi sorar, sonra tarayıcıda `http://localhost:8090` açılır. Pencere kapanınca uygulama da kapanır.

- Veriler bu bilgisayardaki LocalDB'de (`(localdb)\DinoHesap` örneği) `DinoHesap` veritabanında kalıcı durur; uygulamaya başka bilgisayardan erişilemez.
- Netsis kontrolü ve aktarımı için `yerel-ayar.txt` dosyasına SQL kullanıcısını ve şifresini yazın. Yerelde yalnızca adı TEST ile başlayan şirketlere bağlanır.
- Gerekenler: Node.js, .NET SDK 8 ya da üstü, SQL Server LocalDB, ODBC Driver 17.
- Manim ve ISMS bilgileri `yerel-ayar.txt` içindeki `ESKI_HESAP_KAPATMA_AYARI` dosyasından okunur (yalnızca `MANIM_` ve `CARI2_` alanları); istenirse aynı alanlar doğrudan `yerel-ayar.txt`'ye de yazılabilir.
- Açılışta Manim, ISMS ve Netsis bağlantılarının durumu siyah pencereye yazılır.
- Para sayma cihazı uygulamadaki cihaz ayarlarından tanımlanır.

## Kurulum (sunucu)
1. SQL Server'da boş `DinoHesap` veritabanını ve ona yetkili bir kullanıcı oluşturun. Tablolar ilk açılışta kendiliğinden kurulur.
2. `.env.example` dosyasını `server/.env` adıyla kopyalayıp doldurun. Netsis (`CARI_SQL_…`) için yalnızca okuma yetkili kullanıcı yeterlidir.
3. `aktarim/.env.example` dosyasını `aktarim/.env` adıyla kopyalayıp doldurun. `AKTARIM_ANAHTAR` iki dosyada aynı olmalı. SQL kullanıcısının hedef şirkette okuma ve yazma yetkisi olmalı. `mkdir netsis-yedek && chown 1654 netsis-yedek` ile yedek klasörünü hazırlayın.
4. `docker compose up -d --build` (adres: `:8090`, `WEB_PORT` ile değişir)
5. İlk yöneticiyi `x-admin-secret` başlığıyla `POST /api/users` üzerinden açın.

## Kullanıcı rolleri
- **Admin:** her şey; hesabı yeniden açma, aktarımı geri alma, ayarlar ve veri silme.
- **Planlama/Muhasebe:** hesap kapatma, temsilci hesaplarını onaylama, Netsis aktarımı.
- **Şef:** hesap kapatma. Temsilcinin girdiği hesabı kapatamaz.
- **Temsilci:** yalnızca Yönetim > Kullanıcılar'da kendisine verilen pozisyonları görür, hesabını girip onaya gönderir. İzinleri sunucuda beyaz listeyle sınırlıdır (`server/src/temsilci.ts`); yeni eklenen uçlar temsilciye kendiliğinden kapalıdır.

## Netsis Aktarımı
1. Pozisyonun hesabı kapanınca kendiliğinden kontrol edilir.
2. **Netsis Aktarımı** sayfasında pozisyonları seçip **Aktar** deyin. Uyarılı belgeler ancak onay penceresinde işaretlenirse yazılır. Sorunlu belge diğerlerini durdurmaz.
3. Aynı pozisyonu yeniden aktarmak güvenlidir: yazılmış belge ikinci kez yazılmaz.
4. Aktarılan pozisyonun hesabı açılamaz, günü ve dosyası silinemez. Önce yönetici pozisyonun **Belgeler** düğmesinden **… aktarımını geri al** der (her şirket ayrı); silinen satırlar `netsis-yedek` klasörüne XML olarak yedeklenir. Resmî deftere işlenmiş, e-fatura olarak gönderilmiş ya da Netsis'te değiştirilmiş belge silinmez.
5. **Yönetim > Kayıt doğrulama** (yönetici) birer örnek belgeyi yazıp geri alır ve Netsis'in kendi kayıtlarıyla karşılaştırır.

**Otomatik aktarım** Yönetim > Veritabanı bölümünden açılır (varsayılan kapalı): yalnızca hatasız, uyarısız ve torbası tutan pozisyon kendiliğinden yazılır.

**Netsis veritabanını değiştirme:** Yönetici, **Yönetim > Veritabanı** bölümüne adı yazar, **Bağlantıyı dene** ile kontrol edip kaydeder. Bakiye ve cari aramanın veritabanı da orada, ayrı alandadır; boşsa `CARI_SQL_DATABASE` kullanılır. SQL sunucusu, kullanıcı ve şifre ekrandan değişmez. `NETSIS_SIRKETLER` doluysa yalnızca oradaki adlar açılır.

**Canlı şirkete geçiş:** Adı TEST ile başlamayan her veritabanı canlı sayılır ve yalnızca kontrol edilebilir. Yazmak için adını `aktarim/.env` içinde `NETSIS_CANLI_ONAY` listesine ekleyip servisi yeniden başlatın. Ekranda kırmızı uyarı görünür; her aktarım ve geri alma şirket adı yazılarak onaylanır. Otomatik aktarım canlı şirkette ayrıca, bir kez şirket adı yazılarak açılır; veritabanı değişince kapanır. Yerel çalıştırmada (BAT) canlıya yazma hep kapalıdır.

`aktarim/`, Dino Aktarım masaüstü programının kurallarını sunucuda çalıştıran .NET 8 servisidir; `aktarim/src/Kurallar` o programdan kopyalandı ve kasa çıkışı eklendi.

## Geliştirme
- Kural testleri: `dotnet test aktarim/tests`. Sunucu testlerinden önce `dotnet build aktarim/src` çalıştırın.
- Ekran testleri: `npm test`. Sunucu testleri: `cd server && npm test` (Windows + LocalDB gerekir; geçici veritabanı açıp siler).
- Yerelde denemek: `node server/test/yerelSunucu.mjs 3101` ve `node server/test/yerelWeb.mjs`, sonra `http://localhost:5180`. Ağdaki sunuculara bağlanmaz.
