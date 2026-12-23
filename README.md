# Dino Hesap

Satış dosyasını (DIST…_SALES.json) yükleme, pozisyon hesabını kapatma ve Netsis'e aktarma için tek web uygulaması. Hesap Kapatma'nın 23.12.2026'daki kodundan türetildi; **kendi veritabanıyla** (`DinoHesap`) çalışır, eski `HesapKapatma` veritabanına bağlanmaz.

Tasarım ve aşamalar: `../DinoAktarim/docs/tek-uygulama-tasarimi.md`. Şu an aşama 1 tamam; Netsis'e henüz hiçbir şey yazılmıyor.

## Kurulum (sunucu)
1. SQL Server'da boş `DinoHesap` veritabanını ve ona yetkili bir kullanıcı oluşturun. Tablolar ilk açılışta kendiliğinden kurulur.
2. `.env.example` dosyasını `server/.env` adıyla kopyalayıp doldurun. Netsis (`CARI_SQL_…`) için yalnızca okuma yetkili kullanıcı yeterlidir.
3. `docker compose up -d --build` (adres: `:8090`, `WEB_PORT` ile değişir)
4. İlk yöneticiyi `x-admin-secret` başlığıyla `POST /api/users` üzerinden açın.

## Geliştirme
- Ekran testleri: `npm test`. Sunucu testleri: `cd server && npm test` (Windows + LocalDB gerekir; geçici veritabanı açıp siler).
- Yerelde denemek: `node server/test/yerelSunucu.mjs 3101` ve `node server/test/yerelWeb.mjs`, sonra `http://localhost:5180`. Ağdaki sunuculara bağlanmaz.
