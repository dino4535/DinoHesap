# Dino Hesap

Satış dosyasını (DIST…_SALES.json) yükleme, pozisyon hesabını kapatma ve Netsis'e aktarma için tek web uygulaması. Hesap Kapatma'nın 23.12.2026'daki kodundan türetildi; **kendi veritabanıyla** (`DinoHesap`) çalışır, eski `HesapKapatma` veritabanına bağlanmaz.

Tasarım ve aşamalar: `../DinoAktarim/docs/tek-uygulama-tasarimi.md`. Aşama 1 (hesap kapatma) ve aşama 2 (Netsis kontrolü) tamam; **Netsis'e henüz hiçbir şey yazılmıyor**.

## Bu bilgisayarda çalıştırma
`DinoHesap-Baslat.bat` dosyasına çift tıklayın. İlk açılışta yönetici adı ve şifresi sorar, sonra tarayıcıda `http://localhost:8090` açılır. Pencere kapanınca uygulama da kapanır.

- Veriler bu bilgisayardaki LocalDB'de (`(localdb)\DinoHesap` örneği) `DinoHesap` veritabanında kalıcı durur; uygulamaya başka bilgisayardan erişilemez.
- Netsis kontrolü için `yerel-ayar.txt` dosyasına SQL kullanıcısını ve şifresini yazın. Yerelde yalnızca adı TEST ile başlayan şirketlere bağlanır.
- Gerekenler: Node.js, .NET SDK 8 ya da üstü, SQL Server LocalDB, ODBC Driver 17.
- Manim ve ISMS bilgileri `yerel-ayar.txt` içindeki `ESKI_HESAP_KAPATMA_AYARI` dosyasından okunur (yalnızca `MANIM_` ve `CARI2_` alanları); istenirse aynı alanlar doğrudan `yerel-ayar.txt`'ye de yazılabilir.
- Açılışta Manim, ISMS ve Netsis bağlantılarının durumu siyah pencereye yazılır.
- Para sayma cihazı uygulamadaki cihaz ayarlarından tanımlanır.

## Kurulum (sunucu)
1. SQL Server'da boş `DinoHesap` veritabanını ve ona yetkili bir kullanıcı oluşturun. Tablolar ilk açılışta kendiliğinden kurulur.
2. `.env.example` dosyasını `server/.env` adıyla kopyalayıp doldurun. Netsis (`CARI_SQL_…`) için yalnızca okuma yetkili kullanıcı yeterlidir.
3. `aktarim/.env.example` dosyasını `aktarim/.env` adıyla kopyalayıp doldurun. `AKTARIM_ANAHTAR` iki dosyada aynı olmalı. Bu aşamada **yalnızca okuma yetkili** (`db_datareader`) bir SQL kullanıcısı yeterlidir.
4. `docker compose up -d --build` (adres: `:8090`, `WEB_PORT` ile değişir)
5. İlk yöneticiyi `x-admin-secret` başlığıyla `POST /api/users` üzerinden açın.

## Netsis Aktarımı
`aktarim/`, Dino Aktarım masaüstü programının kurallarını sunucuda çalıştıran .NET 8 servisidir; `aktarim/src/Kurallar` o programdan kopyalandı. Kural değişirse geçiş bitene kadar iki yerde de değiştirin. Bağlanılabilecek şirketler yalnızca `aktarim/.env` içindeki `NETSIS_SIRKETLER` listesindedir (varsayılan TEST2026).

## Geliştirme
- Kural testleri: `dotnet test aktarim/tests`. Sunucu testlerinden önce `dotnet build aktarim/src` çalıştırın.
- Ekran testleri: `npm test`. Sunucu testleri: `cd server && npm test` (Windows + LocalDB gerekir; geçici veritabanı açıp siler).
- Yerelde denemek: `node server/test/yerelSunucu.mjs 3101` ve `node server/test/yerelWeb.mjs`, sonra `http://localhost:5180`. Ağdaki sunuculara bağlanmaz.
