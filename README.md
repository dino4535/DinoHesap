# Dino Hesap

Satış dosyasını (DIST…_SALES.json) yükleme, pozisyon hesabını kapatma ve Netsis'e aktarma için tek web uygulaması. Hesap Kapatma'nın 23.12.2026'daki kodundan türetildi; **kendi veritabanıyla** (`DinoHesap`) çalışır, eski `HesapKapatma` veritabanına bağlanmaz.

Tasarım: `../DinoAktarim/docs/tek-uygulama-tasarimi.md`, aşama 3–5 planı: `docs/plan-asama3-5.md`.

## Bu bilgisayarda çalıştırma
`DinoHesap-Baslat.bat` dosyasına çift tıklayın. İlk açılışta yönetici adı ve şifresi sorar, sonra tarayıcıda `http://localhost:8090` açılır. Pencere kapanınca uygulama da kapanır.

- Veriler bu bilgisayardaki LocalDB'de (`(localdb)\DinoHesap` örneği) `DinoHesap` veritabanında kalıcı durur; uygulamaya başka bilgisayardan erişilemez.
- Netsis kontrolü ve aktarımı için kökteki `.env` dosyasına SQL kullanıcısını ve şifresini yazın (Not Defteri ile açılır; git'e girmez). Eski `yerel-ayar.txt` ilk açılışta kendiliğinden `.env` adını alır. Yerelde yalnızca adı TEST ile başlayan şirketlere bağlanır.
- Gerekenler: Node.js, .NET SDK 8 ya da üstü, SQL Server LocalDB, ODBC Driver 17.
- Manim ve ISMS bilgileri `.env` içindeki `ESKI_HESAP_KAPATMA_AYARI` dosyasından okunur (yalnızca `MANIM_` ve `CARI2_` alanları); istenirse aynı alanlar doğrudan `.env`'ye de yazılabilir.
- Açılışta Manim, ISMS ve Netsis bağlantılarının durumu siyah pencereye yazılır.
- Netsis sorgularının süreleri `sorgu-sureleri.log` dosyasına yazılır (yalnızca adım adı ve süre; belge, cari ve tutar yazılmaz).
- Para sayma cihazı uygulamadaki cihaz ayarlarından tanımlanır.
- **Şifre unutulursa** `DinoHesap-Sifre-Yenile.bat` dosyasına çift tıklayın: kullanıcıyı seçip yeni şifreyi yazarsınız. Başka hiçbir veri değişmez, uygulama açıkken de çalışır (yalnızca bu bilgisayardaki kurulum için).
- **Yedek ve veritabanı yapısı:** `DinoHesap-Yedekle.bat` dosyasına çift tıklayın (uygulama açık olabilir). `veritabani` klasörüne yapıyı (`yapi.sql`), Türkçe açıklamalı belgeyi (`yapi.md`) ve `yedek` alt klasörüne verilerle birlikte tam yedeği (`.bak`) yazar. Yedekler gerçek müşteri verisi içerir, git'e girmez.
- **Yedek alma ve geri dönme (uygulamadan):** Uygulama açıkken her gün kendiliğinden bir yedek alınır; eskiler silinmez, alınamazsa nedeni ekranda yazar. Yönetim > Yedekler bölümünde Admin ayrıca yedek alır ya da bir yedeğe döner. Yedekler tek diskte kalmasın diye `YEDEK_DIZINI` başka bir diskteki klasör yapılabilir (`.env`). Kapatmak için `OTOMATIK_YEDEK=false`. Geri dönmeden önce şimdiki hâlin yedeği kendiliğinden alınır; dönülemezse veriler önceki hâline getirilir. BAT ile alınan yedekler de aynı listede görünür. Netsis'teki kayıtlar değişmez.
- **Uygulama hiç açılmıyorsa** yedekten SSMS ile dönülür: uygulamayı kapatın, `(localdb)\DinoHesap` sunucusuna bağlanıp Veritabanları > Geri Yükle > Aygıt bölümünden `.bak` dosyasını seçin, hedefe `DinoHesap` yazıp Seçenekler'de "Var olan veritabanının üzerine yaz"ı işaretleyin.

## Kurulum (Ubuntu, Docker)
Ubuntu 22.04 ya da üstü ve internet bağlantısı yeterlidir. Veritabanı da burada kurulacaksa 64 bit Intel/AMD sunucu, en az 4 GB bellek ve 10 GB boş disk gerekir. Sunucuda tek komut:

```bash
git clone https://github.com/dino4535/DinoHesap.git && cd DinoHesap && ./kur.sh
```

Depo gizli olduğu için `git clone` GitHub kullanıcı adını ve **erişim anahtarını** sorar (GitHub şifresi kabul edilmez). Anahtar: GitHub > Settings > Developer settings > Fine-grained tokens; yalnızca bu depo, yalnızca **Contents: Read-only**. `git` yoksa: `sudo apt install git`.

Kurulum kendi yığınında durur, sunucudaki başka Docker programlarına dokunmaz:

| | |
|---|---|
| Yığın (stack) | `dino-hesap`; ağı `dino-hesap_default` |
| Kaplar | `web` (ekran), `api` (sunucu), `aktarim` (Netsis servisi), `mssql` (veritabanı; mevcut SQL Server seçilirse yok), `https` (yalnızca dış ağ açılırsa) |
| Volume'lar | `dino-hesap_veritabani` ve `dino-hesap_yedek` (yalnızca veritabanı bu yığındaysa), `dino-hesap_netsis-yedek` (geri alınan belgeler), `dino-hesap_sertifika` |
| Dışarıya açık | yalnızca `web` (8090); dış ağ açılırsa 80 ve 443 |

`docker compose down` volume'ları silmez. **`docker compose down -v` bütün verileri siler**, kullanmayın.

`kur.sh` sırayla:
1. Docker yoksa Ubuntu'nun paketlerinden kurar (önce sorar).
2. Ayarları sorar ve `.env` dosyasını oluşturur. SQL bilgileri yazıldığı anda denenir, yanlışsa yeniden sorulur:
   - **Uygulamanın veritabanı:** önce yeri sorulur. **1) Mevcut SQL Server** (varsayılan): SQL Server adresini ve bir SQL yöneticisini (ör. `sa`) yazarsınız; veritabanını, uygulamaya özel SQL kullanıcısını ve güçlü şifresini kendisi oluşturur. Yönetici şifresi kaydedilmez. İsterseniz hazır bir veritabanı da gösterilebilir. **2) Bu sunucuda:** SQL Server Express aynı yığında, kendi volume'unda kurulur (Microsoft lisansını onaylarsınız; en çok 10 GB veri). Şifreler kendiliğinden üretilir, başka soru sorulmaz.
   - **Netsis, Manim, ISMS, e-Logo:** istenmeyen bölüm atlanır, sonra tanımlanabilir. Canlı şirkete yazma kapalı kalır.
   - **Adres:** ofis içi bağlantı noktası (8090) ve istenirse dış ağ için alan adı.
3. Gizli anahtarları üretir, uygulamayı kurup açar, ilk yöneticinin adını ve şifresini sorar, bağlantıları denetler.

Uygulama `http://sunucu:8090` adresinde açılır ve sunucu yeniden başlayınca kendiliğinden kalkar. Kurulum yarıda kalırsa `./kur.sh` kaldığı yerden sürdürür.

- **"Bu klasöre yazma izniniz yok":** proje `sudo` ile indirilmiştir. Klasörün içinde `sudo chown -R "$USER": .` çalıştırın.
- **Boş bellek azsa** derlemeden önce 4 GB takas alanı ekleyin: `sudo fallocate -l 4G /takas && sudo chmod 600 /takas && sudo mkswap /takas && sudo swapon /takas`. Sunucu yeniden başlayınca kapanır; kalıcı olması için `/etc/fstab` dosyasına `/takas none swap sw 0 0` satırı eklenir.
- **Ayarları değiştirmek:** `./kur.sh ayarlar`. Değişmeyecek bölümleri Enter ile geçin.
- **SQL Server aynı Ubuntu'daysa** adres olarak `localhost` değil sunucunun ağ adresini yazın.
- **SQL Server tarafında** TCP/IP ve karma oturum (SQL Server authentication) açık olmalı, güvenlik duvarı Ubuntu'nun adresine 1433 izni vermeli.
- **Güncelleme:** `git pull && ./kur.sh`. `.env` ve volume'lar korunur.
- **Bu bilgisayardaki verileri taşımak (veritabanı yığındaysa):** `DinoHesap-Yedekle.bat` ile yedek alın, `veritabani/yedek` içindeki `.bak` dosyasını sunucuya kopyalayın, kurulumdan sonra `./kur.sh yedek-yukle DinoHesap_….bak` çalıştırın ve uygulamada Yönetim > Yedekler bölümünden o yedeğe dönün. Kullanıcılar, ayarlar ve hesaplar birlikte gelir; sonra eski kullanıcı adınızla girersiniz.
- **Verileri ağdaki SQL Server'a taşımak:** uygulamayı kapatın, `DinoHesap-Yedekle.bat` ile yedek alın ve `.bak` dosyasını kurulumdan **önce** yeni SQL Server'a `DinoHesap` adıyla geri yükleyin (SSMS). Kurulumda veritabanı adına `DinoHesap` yazın; veriler korunur, kullanıcının yetkisi kendiliğinden verilir. Kullanıcılar, ayarlar ve hesaplar birlikte gelir.
- **Eski SQL Server:** Netsis servisi "SSL Handshake" ya da "pre-login" hatası verirse `kur.sh` eski şifreleme sürümüne izin vermeyi önerir (yalnızca Netsis bağlantısında; `.env` içinde `NETSIS_OPENSSL_CONF`).
- **İzleme:** `/api/health/veritabani` veritabanına ulaşılamıyorsa 503 döner; girişsiz okunur, ayrıntı vermez.
- **Yedek:** uygulama her gün `yedek` volume'una yedek alır ama o da aynı disktedir. Düzenli olarak başka yere kopyalayın: `docker compose cp mssql:/yedek ./yedek-kopya` ve `docker compose cp aktarim:/yedek ./netsis-yedek-kopya`. `.env` dosyasını da saklayın; veritabanının şifresi yalnızca oradadır.
- **Günlükler:** `docker compose logs --tail 100 api` (ya da `aktarim`, `web`).
- **Dış ağdan kullanım:** aşağıdaki bölüme bakın. `8090` bağlantı noktasını (http) internete açmayın.

### Telefondan, dış ağdan giriş (https)
Temsilciler ofis dışından girecekse:

1. **Alan adı:** bir alt alan adını (örneğin `hesap.firmaniz.com`) A kaydıyla ofisin sabit dış IP adresine yönlendirin.
2. **Modem:** dışarıdan gelen 80 ve 443'ü Ubuntu sunucusuna yönlendirin. Başka bağlantı noktası açmayın.
3. **Ayar:** `./kur.sh ayarlar` çalıştırıp son bölümde alan adını yazın. Sertifika ücretsiz alınır (Let's Encrypt) ve kendiliğinden yenilenir. Aynı yere `-` yazılınca dış erişim kapanır.

Sunucuda 80 ya da 443 doluysa `.env` içindeki `HTTP_PORT` ve `HTTPS_PORT` değerlerini değiştirin, modemde 80 ve 443'ü o numaralara yönlendirin. Ofis içi `http://sunucu:8090` adresi çalışmaya devam eder.

Telefonda adresi açtıktan sonra tarayıcı menüsünden **Ana ekrana ekle** denirse uygulama kendi simgesiyle açılır. Telefon kaybolursa Yönetim > Kullanıcılar'da kullanıcıya yeni şifre verin ya da girişini kapatın; açık oturumu en geç 30 saniyede düşer.

## Kullanıcı rolleri
- **Admin:** her şey; hesabı yeniden açma, aktarımı geri alma, ayarlar ve veri silme.
- **Planlama/Muhasebe:** hesap kapatma, temsilci hesaplarını onaylama, Netsis aktarımı.
- **Şef:** hesap kapatma. Temsilcinin girdiği hesabı kapatamaz.
- **Temsilci:** yalnızca Yönetim > Kullanıcılar'da kendisine verilen pozisyonları görür, hesabını girip onaya gönderir. İzinleri sunucuda beyaz listeyle sınırlıdır (`server/src/temsilci.ts`); yeni eklenen uçlar temsilciye kendiliğinden kapalıdır.

### Ekran izinleri
Yönetim > Kullanıcılar'da menüdeki her ekran kullanıcıya ayrı açılır ya da kapatılır; kural sunucuda da uygulanır (`server/src/ekranIzni.ts`). Rol seçilince o rolün olağan ekranları işaretlenir. İzin ekranı **görmeyi** sağlar; e-Logo taraması, iptal faturasına durum ekleme ve Loomis işlemleri ayrıca Admin ya da Planlama/Muhasebe rolü ister. Yönetim yalnızca Admin'dedir, temsilcinin ekranları sabittir.

## Fatura Kontrol
Gün ve depo bazında rapor: satış dosyasındaki her fatura **e-Logo'da** ve **Netsis'te** var mı, e-Logo durumu ne. Sorunlular ayrı listelenir, Excel'e aktarılır. Netsis'ten ve e-Logo'dan **yalnızca okunur**. "e-Logo'yu tara" arka planda çalışır; biten her gün, uygulama açıksa ertesi sabah 06.00'dan sonra bir kez kendiliğinden taranır (kapatmak için `ELOGO_OTOMATIK=false`).

## Fatura Eşleştirme
Olağan olarak Admin ve Planlama/Muhasebe'ye açıktır. Seçilen aralıkta (en çok 31 gün, tek yıl) Netsis'teki **bütün şubelerin** giden ve gelen faturaları ile e-Logo iki yönlü karşılaştırılır: hangisinde yok, reddedilmiş mi, iptal mi, zarfı hatalı mı, tutarı farklı mı. Netsis'ten ve e-Logo'dan **yalnızca okunur**; hangi Netsis veritabanına bakılacağı ekrandan seçilir ve aktarım ayarını değiştirmez.
- Numara Netsis'te 15, resmî faturada 16 hanedir (`D11202600011859` = `D112026000011859`); iki yazılış aynı sayılır. Gelen faturada aynı numara başka satıcılarda da olabildiği için satıcının vergi numarasına, o boşsa tutara da bakılır.
- **e-Logo'yu tara** öğrendiğini saklar; ikinci tarama yalnızca yeni, yanıtı kesinleşmemiş ve sonradan iptal edilebilen (e-Arşiv) faturaları sorar. Taranmamış günün faturası "yok" değil "bakılmadı" görünür.
- Gelen e-Arşiv faturaları e-Logo'da listelenmez; böyle bir alış faturası "e-Logo'da yok" görünür.

## Nakit Takibi ve İptal E-Faturalar
- **Nakit Takibi** (değişiklik: Admin, Planlama/Muhasebe): kapanan hesapların nakdi gün ve temsilci bazında; seçilenler "Loomis'e gönderildi" işaretlenir. Gönderilmiş hesap, gönderim geri alınmadan açılamaz ve silinemez. **Loomis gönderimleri** sekmesindeki "Yazdır / PDF", hesap kapanışında sayılan banknotlarla teslim formunu basar.
- **Netsis kasası ile karşılaştır:** depoda olması gereken nakit ile Netsis kasa bakiyesi gün gün. Depo için bir kez **başlangıç tutarı** girilir. Uygulama Netsis'e yazmaz; Loomis ve bankaya yatırma çıkışını muhasebe girer. Netsis kasa kartındaki devir bakiyeye dahildir. Her şubenin kasası ayrıdır; iki depoya aynı kasa seçilemez, şubelerin tutarları ekranda birleştirilmez.
- **İptal E-Faturalar:** yalnızca iptal edilen e-Faturalar (`D` serisi); `I`/`S`/`M` serileri e-Arşiv olduğu için listelenmez. Admin ve Planlama/Muhasebe her faturaya **manuel durum** ekler ("Faturaya iade kesildi", "GİB üzerinden iptal edildi"); Excel'e aktarılır. **e-Logo'dan sorgula** düğmesi, faturanın e-Logo'da KEP, noter ya da GİB Portal ile iptal edilip edilmediğini gösterir; `ELOGO_URL`, `ELOGO_USER`, `ELOGO_PASSWORD` ayarları gerekir (`.env`). e-Logo'ya belge gönderilmez, yalnızca sorgulanır. Ayrıntı: `docs/plan-nakit-ve-iptal.md`.

## Netsis Aktarımı
1. Pozisyonun hesabı kapanınca kendiliğinden kontrol edilir.
2. **Netsis Aktarımı** sayfasında pozisyonları seçip **Aktar** deyin. Uyarılı belgeler ancak onay penceresinde işaretlenirse yazılır. Sorunlu belge diğerlerini durdurmaz.
3. Aynı pozisyonu yeniden aktarmak güvenlidir: yazılmış belge ikinci kez yazılmaz.
4. Aktarılan pozisyonun hesabı açılamaz, günü ve dosyası silinemez. Önce yönetici pozisyonun **Belgeler** düğmesinden **… aktarımını geri al** der (her şirket ayrı); test şirketinde pozisyon listesinin altındaki **Günün … aktarımını geri al** düğmesi günün hepsini birden geri alır; silinen satırlar `netsis-yedek` klasörüne sıkıştırılmış XML (`.xml.gz`) olarak yedeklenir. Resmî deftere işlenmiş, e-fatura olarak gönderilmiş ya da Netsis'te değiştirilmiş belge silinmez.
5. **Yönetim > Kayıt doğrulama** (yönetici) birer örnek belgeyi yazıp geri alır ve Netsis'in kendi kayıtlarıyla karşılaştırır.

**Muhasebe hesapları** Yönetim > Depolar bölümünde her depo için ayrı girilir. İskontolu faturada satış hesabına iskonto öncesi tutar alacak, **İskonto** hesabına iskonto borç yazılır; toplam KDV değişmez. Fatura başlığında iskonto **Genel iskonto 1** alanındadır. Hesaplanan KDV, iskonto düşülmüş KDV'siz satışın %20'sidir; toplam KDV'nin kalanı özel matrah KDV hesabına yazılır. İskonto hesabı boşsa yalnızca iskontolu faturalar aktarılmaz.

**Otomatik aktarım** Yönetim > Veritabanı bölümünden açılır (varsayılan kapalı): yalnızca hatasız, uyarısız ve torbası tutan pozisyon kendiliğinden yazılır.

**Netsis veritabanını değiştirme:** Yönetici, **Yönetim > Veritabanı** bölümüne adı yazar, **Bağlantıyı dene** ile kontrol edip kaydeder. Bakiye ve cari aramanın veritabanı da orada, ayrı alandadır; boşsa `CARI_SQL_DATABASE` kullanılır. SQL sunucusu, kullanıcı ve şifre ekrandan değişmez. `NETSIS_SIRKETLER` doluysa yalnızca oradaki adlar açılır.

**Canlı şirkete geçiş:** Adı TEST ile başlamayan her veritabanı canlı sayılır ve yalnızca kontrol edilebilir. Yazmak için adını sunucudaki `.env` dosyasında `NETSIS_CANLI_ONAY` listesine ekleyip `./kur.sh` çalıştırın. Ekranda kırmızı uyarı görünür; her aktarım ve geri alma şirket adı yazılarak onaylanır. Otomatik aktarım canlı şirkette ayrıca, bir kez şirket adı yazılarak açılır; veritabanı değişince kapanır. Yerel çalıştırmada (BAT) canlıya yazma hep kapalıdır.

`aktarim/`, Dino Aktarım masaüstü programının kurallarını sunucuda çalıştıran .NET 8 servisidir; `aktarim/src/Kurallar` o programdan kopyalandı ve kasa çıkışı eklendi.

## Geliştirme
- Kural testleri: `dotnet test aktarim/tests`. Sunucu testlerinden önce `dotnet build aktarim/src` çalıştırın.
- Ekran testleri: `npm test`. Sunucu testleri: `cd server && npm test` (Windows + LocalDB gerekir; geçici veritabanı açıp siler).
- Yerelde denemek: `node server/test/yerelSunucu.mjs 3101` ve `node server/test/yerelWeb.mjs`, sonra `http://localhost:5180`. Ağdaki sunuculara bağlanmaz.
