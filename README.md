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
- **Şifre unutulursa** `DinoHesap-Sifre-Yenile.bat` dosyasına çift tıklayın: kullanıcıyı seçip yeni şifreyi yazarsınız. Başka hiçbir veri değişmez, uygulama açıkken de çalışır (yalnızca bu bilgisayardaki kurulum için).
- **Yedek ve veritabanı yapısı:** `DinoHesap-Yedekle.bat` dosyasına çift tıklayın (uygulama açık olabilir). `veritabani` klasörüne yapıyı (`yapi.sql`), Türkçe açıklamalı belgeyi (`yapi.md`) ve `yedek` alt klasörüne verilerle birlikte tam yedeği (`.bak`) yazar. Yedekler gerçek müşteri verisi içerir, git'e girmez.
- **Yedekten dönme** (şimdiki veriler yedektekilerle değişir, önce yeni bir yedek alın): uygulamayı kapatın; SSMS ile `(localdb)\DinoHesap` sunucusuna bağlanıp Veritabanları > Geri Yükle > Aygıt bölümünden `.bak` dosyasını seçin, hedefe `DinoHesap` yazıp Seçenekler'de "Var olan veritabanının üzerine yaz"ı işaretleyin.

## Kurulum (Ubuntu, Docker)
Gerekenler: Docker Engine ve Compose eklentisi (https://docs.docker.com/engine/install/ubuntu/). Sunucunun uygulama veritabanı, Netsis, ISMS (1433) ve Manim adreslerine ağdan erişebilmesi gerekir.

1. **Veritabanı.** SQL Server'da (SSMS ile) boş veritabanını ve kullanıcısını açın; tablolar ilk açılışta kendiliğinden kurulur:
   ```sql
   CREATE DATABASE DinoHesap COLLATE Turkish_CI_AS;
   GO
   CREATE LOGIN dinohesap WITH PASSWORD = 'buraya-güçlü-şifre';
   GO
   USE DinoHesap;
   CREATE USER dinohesap FOR LOGIN dinohesap;
   ALTER ROLE db_owner ADD MEMBER dinohesap;
   ```
2. **Dosyalar.** Proje klasöründe paketi oluşturup sunucuya kopyalayın (şifreler ve yerel ayarlar pakete girmez):
   ```powershell
   git archive -o DinoHesap.tar.gz --prefix=dinohesap/ main
   scp DinoHesap.tar.gz kullanici@sunucu:
   ```
3. **Kurulum.** Sunucuda:
   ```bash
   tar xzf DinoHesap.tar.gz && cd dinohesap
   ./kur.sh      # .env dosyasını ve gizli anahtarları oluşturur
   nano .env     # veritabanı, Netsis, Manim ve ISMS bilgileri
   ./kur.sh      # kurar, ilk yöneticiyi sorar, bağlantıları denetler
   ```
   Uygulama `http://sunucu:8090` adresinde açılır (`WEB_PORT` ile değişir) ve sunucu yeniden başlayınca kendiliğinden kalkar.

- **Güncelleme:** 2. adımı yineleyin, sunucuda `tar` ile üzerine açıp `./kur.sh` çalıştırın. `.env`, `netsis-yedek` ve veritabanı korunur.
- **Bu bilgisayardaki verileri taşımak:** uygulamayı kapatın, `sqlcmd -S "(localdb)\DinoHesap" -Q "BACKUP DATABASE DinoHesap TO DISK='D:\DinoHesap.bak'"` ile yedek alın ve sunucudaki SQL Server'a `DinoHesap` adıyla geri yükleyin. Sonra 1. adımdaki kullanıcıyı bu veritabanında oluşturun. Kullanıcılar, ayarlar ve hesaplar birlikte gelir.
- **Eski SQL Server:** Netsis bağlantısı "SSL Handshake" ya da "pre-login" hatası verirse `.env` içinde `NETSIS_OPENSSL_CONF` satırını açıp `./kur.sh` çalıştırın.
- **Yedek:** `DinoHesap` veritabanını, `.env` dosyasını ve `netsis-yedek` klasörünü yedekleyin.
- **Günlükler:** `docker compose logs --tail 100 api` (ya da `aktarim`, `web`).
- **Dış ağdan kullanım:** aşağıdaki bölüme bakın. `8090` bağlantı noktasını (http) internete açmayın.

### Telefondan, dış ağdan giriş (https)
Temsilciler ofis dışından girecekse:

1. **Alan adı:** bir alt alan adını (örneğin `hesap.firmaniz.com`) A kaydıyla ofisin sabit dış IP adresine yönlendirin.
2. **Modem:** dışarıdan gelen 80 ve 443'ü Ubuntu sunucusuna yönlendirin. Başka bağlantı noktası açmayın.
3. **Ayar:** `.env` içinde `SITE_ADRESI=hesap.firmaniz.com` yazıp `./kur.sh` çalıştırın. Sertifika ücretsiz alınır (Let's Encrypt) ve kendiliğinden yenilenir. `SITE_ADRESI` boşaltılıp `./kur.sh` çalıştırılınca dış erişim kapanır.

Sunucuda 80 ya da 443 doluysa `.env` içindeki `HTTP_PORT` ve `HTTPS_PORT` değerlerini değiştirin, modemde 80 ve 443'ü o numaralara yönlendirin. Ofis içi `http://sunucu:8090` adresi çalışmaya devam eder.

Telefonda adresi açtıktan sonra tarayıcı menüsünden **Ana ekrana ekle** denirse uygulama kendi simgesiyle açılır. Telefon kaybolursa Yönetim > Kullanıcılar'da kullanıcıya yeni şifre verin ya da girişini kapatın; açık oturumu en geç 30 saniyede düşer.

## Kullanıcı rolleri
- **Admin:** her şey; hesabı yeniden açma, aktarımı geri alma, ayarlar ve veri silme.
- **Planlama/Muhasebe:** hesap kapatma, temsilci hesaplarını onaylama, Netsis aktarımı.
- **Şef:** hesap kapatma. Temsilcinin girdiği hesabı kapatamaz.
- **Temsilci:** yalnızca Yönetim > Kullanıcılar'da kendisine verilen pozisyonları görür, hesabını girip onaya gönderir. İzinleri sunucuda beyaz listeyle sınırlıdır (`server/src/temsilci.ts`); yeni eklenen uçlar temsilciye kendiliğinden kapalıdır.

## Nakit Takibi ve İptal Faturalar
- **Nakit Takibi** (Admin, Planlama/Muhasebe): kapanan hesapların nakdi gün ve temsilci bazında; seçilenler "Loomis'e gönderildi" işaretlenir. Gönderilmiş hesap, gönderim geri alınmadan açılamaz ve silinemez.
- **Netsis kasası ile karşılaştır:** depoda olması gereken nakit ile Netsis kasa bakiyesi gün gün. Depo için bir kez **başlangıç tutarı** girilir. Uygulama Netsis'e yazmaz; Loomis ve bankaya yatırma çıkışını muhasebe girer. Netsis kasa kartındaki devir bakiyeye eklenmez, varsa ekranda uyarılır.
- **İptal Faturalar:** tarih aralığına göre, `D` serisi e-Fatura, `I`/`S`/`M` serileri e-Arşiv; Excel'e aktarılır. Ayrıntı: `docs/plan-nakit-ve-iptal.md`.

## Netsis Aktarımı
1. Pozisyonun hesabı kapanınca kendiliğinden kontrol edilir.
2. **Netsis Aktarımı** sayfasında pozisyonları seçip **Aktar** deyin. Uyarılı belgeler ancak onay penceresinde işaretlenirse yazılır. Sorunlu belge diğerlerini durdurmaz.
3. Aynı pozisyonu yeniden aktarmak güvenlidir: yazılmış belge ikinci kez yazılmaz.
4. Aktarılan pozisyonun hesabı açılamaz, günü ve dosyası silinemez. Önce yönetici pozisyonun **Belgeler** düğmesinden **… aktarımını geri al** der (her şirket ayrı); silinen satırlar `netsis-yedek` klasörüne XML olarak yedeklenir. Resmî deftere işlenmiş, e-fatura olarak gönderilmiş ya da Netsis'te değiştirilmiş belge silinmez.
5. **Yönetim > Kayıt doğrulama** (yönetici) birer örnek belgeyi yazıp geri alır ve Netsis'in kendi kayıtlarıyla karşılaştırır.

**Otomatik aktarım** Yönetim > Veritabanı bölümünden açılır (varsayılan kapalı): yalnızca hatasız, uyarısız ve torbası tutan pozisyon kendiliğinden yazılır.

**Netsis veritabanını değiştirme:** Yönetici, **Yönetim > Veritabanı** bölümüne adı yazar, **Bağlantıyı dene** ile kontrol edip kaydeder. Bakiye ve cari aramanın veritabanı da orada, ayrı alandadır; boşsa `CARI_SQL_DATABASE` kullanılır. SQL sunucusu, kullanıcı ve şifre ekrandan değişmez. `NETSIS_SIRKETLER` doluysa yalnızca oradaki adlar açılır.

**Canlı şirkete geçiş:** Adı TEST ile başlamayan her veritabanı canlı sayılır ve yalnızca kontrol edilebilir. Yazmak için adını sunucudaki `.env` dosyasında `NETSIS_CANLI_ONAY` listesine ekleyip `./kur.sh` çalıştırın. Ekranda kırmızı uyarı görünür; her aktarım ve geri alma şirket adı yazılarak onaylanır. Otomatik aktarım canlı şirkette ayrıca, bir kez şirket adı yazılarak açılır; veritabanı değişince kapanır. Yerel çalıştırmada (BAT) canlıya yazma hep kapalıdır.

`aktarim/`, Dino Aktarım masaüstü programının kurallarını sunucuda çalıştıran .NET 8 servisidir; `aktarim/src/Kurallar` o programdan kopyalandı ve kasa çıkışı eklendi.

## Geliştirme
- Kural testleri: `dotnet test aktarim/tests`. Sunucu testlerinden önce `dotnet build aktarim/src` çalıştırın.
- Ekran testleri: `npm test`. Sunucu testleri: `cd server && npm test` (Windows + LocalDB gerekir; geçici veritabanı açıp siler).
- Yerelde denemek: `node server/test/yerelSunucu.mjs 3101` ve `node server/test/yerelWeb.mjs`, sonra `http://localhost:5180`. Ağdaki sunuculara bağlanmaz.
