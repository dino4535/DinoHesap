# Dino Hesap veritabanı

Bu belgeyi `DinoHesap-Yedekle.bat` veritabanının kendisinden üretir. 35 tablo, 289 alan. Kurulum komutları: `yapi.sql`.

## Kullanıcılar

### dbo.Users

Uygulamaya giren kullanıcılar.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **Id** (anahtar) | int |  | Sıra numarası |
| UserName | nvarchar(64) |  | Kullanıcı adı |
| PasswordSalt | varbinary(16) |  | Şifre özetinin rastgele tuzu |
| PasswordHash | varbinary(32) |  | Şifrenin geri çevrilemeyen özeti (PBKDF2); şifrenin kendisi tutulmaz |
| IsAdmin | bit |  | Yönetici mi |
| IsActive | bit |  | Girişi açık mı |
| CreatedAt | datetime2(0) |  | Oluşturma zamanı (UTC) |
| RoleCode | nvarchar(32) | evet | Rol: ADMIN, PLAN_MUHASEBE, SHEF, TEMSILCI |
| SifreZamani | bigint | evet | Şifrenin verildiği an (epoch, ms); daha önce açılmış oturumlar geçersizdir |

- Aynı `UserName` ikinci kez girilemez

### dbo.UserScreenPermissions

Kullanıcının hangi ekranları görebildiği.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **UserName** (anahtar) | nvarchar(64) |  | Kullanıcı adı |
| CanMain | bit |  | Ana ekran |
| CanMutabakat | bit |  | Mutabakat |
| CanBayiHavaleMatch | bit |  | Bayi havale eşleştirme |
| CanPositionRepresentative | bit |  | Pozisyon–temsilci tanımları |
| CanUserAdmin | bit |  | Kullanıcı yönetimi |
| UpdatedBy | nvarchar(64) | evet | Son değiştiren kullanıcı |
| UpdatedAt | datetime2(0) |  | Son değişiklik zamanı (UTC) |
| CanNetsisAktarim | bit | evet | Netsis aktarımı; boşsa role göre belirlenir |

### dbo.KullaniciPozisyon

Temsilci rolündeki kullanıcının kapatabildiği pozisyonlar.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **UserName** (anahtar) | nvarchar(64) |  | Kullanıcı adı |
| **PositionCode** (anahtar) | nvarchar(64) |  | Pozisyon kodu |

## Yüklenen satış dosyaları

### dbo.ImportFiles

Yüklenen dosyaların listesi.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **Id** (anahtar) | int |  | Sıra numarası |
| FileName | nvarchar(260) |  | Dosya adı |
| FileDate | date | evet | Satış dosyasının günü |
| DepotCode | nvarchar(32) | evet | Depo kodu (DIST2F, DIST2K, DIST28) |
| DepotCodeParsed | nvarchar(32) | evet | Dosya adından okunan depo |
| DepotCodeSelected | nvarchar(32) | evet | Yüklerken seçilen depo |
| ImportedAt | datetime2(0) |  | Yükleme zamanı (UTC) |
| InvoiceCount | int |  | Fatura sayısı |
| PaymentCount | int |  | Ödeme sayısı |
| JsonId | nvarchar(64) | evet | Dosyanın içindeki Id |
| JsonRowCount | int | evet | Dosyanın içindeki satır sayısı |
| JsonModDate | datetime2(0) | evet | Dosyanın içindeki değişiklik tarihi |

- Aynı `FileName` ikinci kez girilemez

### dbo.SatisDosyasi

Yüklenen dosyaların aslı.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **Id** (anahtar) | int |  | Dosya numarası |
| FileName | nvarchar(260) |  | Dosya adı |
| FileDate | date |  | Satış dosyasının günü |
| DepotCode | nvarchar(32) |  | Depo kodu (DIST2F, DIST2K, DIST28) |
| Sha256 | char(64) |  | İçeriğin özeti; aynı dosya ikinci kez saklanmaz |
| Icerik | varbinary(MAX) |  | Dosyanın kendisi (gzip ile sıkıştırılmış) |
| Yukleyen | nvarchar(64) |  | Yükleyen kullanıcı |
| YuklemeZamani | datetime2(0) |  | Yükleme zamanı (UTC) |

- Aynı `FileDate + DepotCode + Sha256` ikinci kez girilemez

### dbo.SatisPozisyon

Her pozisyonun şu anki verisinin hangi dosyadan geldiği.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **FileDate** (anahtar) | date |  | Satış dosyasının günü |
| **DepotCode** (anahtar) | nvarchar(32) |  | Depo kodu (DIST2F, DIST2K, DIST28) |
| **PositionCode** (anahtar) | nvarchar(64) |  | Pozisyon kodu |
| Ozet | char(64) |  | Pozisyon verisinin özeti; yeni dosyada değişip değişmediği buradan anlaşılır |
| DosyaId | int |  | Verinin geldiği dosya |
| Zaman | datetime2(0) |  | Kayıt zamanı (UTC) |

- `DosyaId` → `dbo.SatisDosyasi.Id`

## Fatura ve tahsilat (satış dosyasından)

### dist2k.FACT_INVOICE

Faturalar.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **invoice_code** (anahtar) | nvarchar(60) |  | Fatura kodu |
| is_edos | bit |  | Dosyadaki ISEDOS bilgisi |
| legal_number | nvarchar(64) |  | Resmî fatura numarası |
| status | char(1) |  | Durum; X = iptal |
| sales_type | nvarchar(20) |  | Satış türü |
| issue_date | datetime2(0) |  | Fatura tarihi |
| due_date | datetime2(0) | evet | Vade tarihi |
| credit_days | int |  | Vade günü |
| net_amount | decimal(18,4) |  | Net tutar |
| outstanding_amount | decimal(18,4) |  | Kalan borç |
| tax_amount | decimal(18,4) |  | Vergi tutarı |
| total_discount | decimal(18,4) |  | Toplam iskonto |
| customer_code | nvarchar(30) |  | Müşteri kodu |
| position_code | nvarchar(20) |  | Pozisyon kodu |
| source_file_name | nvarchar(260) | evet | Kaydın geldiği dosyanın adı |
| source_file_date | date | evet | Kaydın geldiği dosyanın günü |
| source_depot_code | nvarchar(32) | evet | Kaydın geldiği depo |
| invoice_id | int |  | Faturanın kısa numarası; satırlar bununla bağlanır |

- `customer_code` → `dist2k.DIM_CUSTOMER.customer_code`
- `position_code` → `dist2k.DIM_POSITION.position_code`
- Aynı `invoice_id` ikinci kez girilemez

### dist2k.FATURA_SATIRI

Fatura satırları. Fatura ve ürün kodlarıyla okumak için dist2k.FACT_INVOICE_LINE görünümünü kullanın.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **invoice_id** (anahtar) | int |  | Faturanın kısa numarası; satırlar bununla bağlanır |
| **line_no** (anahtar) | smallint |  | Faturadaki sırası |
| product_id | int |  | Ürünün kısa numarası; satırlar bununla bağlanır |
| quantity | float |  | Miktar (paket); raporda 10’a bölünüp karton gösterilir |
| net_amount | decimal(18,4) |  | Net tutar |
| gross_amount | decimal(18,4) |  | Brüt tutar |
| price | decimal(18,4) |  | Birim fiyat |
| availability | bit |  | Dosyadaki AVAILABILITY bilgisi |

- `invoice_id` → `dist2k.FACT_INVOICE.invoice_id`
- `product_id` → `dist2k.DIM_PRODUCT.product_id`

### dist2k.FACT_INVOICE_PAYMENT

Faturayla birlikte alınan ödemeler.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **payment_code** (anahtar) | nvarchar(300) |  | Ödeme kodu |
| invoice_code | nvarchar(60) |  | Fatura kodu |
| issue_date | datetime2(0) | evet | Ödeme tarihi |
| amount | decimal(18,4) |  | Tutar |
| paymentform_code | nvarchar(20) | evet | Ödeme biçimi kodu (CASH, HAVALE, VADETAH…) |
| paymentform_desc | nvarchar(50) | evet | Ödeme biçiminin adı |
| source_file_name | nvarchar(260) | evet | Kaydın geldiği dosyanın adı |
| source_file_date | date | evet | Kaydın geldiği dosyanın günü |
| source_depot_code | nvarchar(32) | evet | Kaydın geldiği depo |
| position_code | nvarchar(20) | evet | Pozisyon kodu |
| customer_code | nvarchar(30) | evet | Müşteri kodu |

- `invoice_code` → `dist2k.FACT_INVOICE.invoice_code`

### dist2k.FACT_COLLECTION

Eski faturalar için yapılan tahsilatlar.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **collection_code** (anahtar) | nvarchar(300) |  | Tahsilat kodu |
| invoice_code | nvarchar(60) | evet | Tahsil edilen fatura; bu veritabanında olmayabilir |
| position_code | nvarchar(20) |  | Pozisyon kodu |
| customer_code | nvarchar(30) |  | Müşteri kodu |
| issue_date | datetime2(0) | evet | Tahsilat tarihi |
| amount | decimal(18,4) |  | Tutar |
| paymentform_code | nvarchar(20) | evet | Ödeme biçimi kodu (CASH, HAVALE, VADETAH…) |
| paymentform_desc | nvarchar(50) | evet | Ödeme biçiminin adı |
| source_file_name | nvarchar(260) | evet | Kaydın geldiği dosyanın adı |
| source_file_date | date | evet | Kaydın geldiği dosyanın günü |
| source_depot_code | nvarchar(32) | evet | Kaydın geldiği depo |

- `customer_code` → `dist2k.DIM_CUSTOMER.customer_code`
- `position_code` → `dist2k.DIM_POSITION.position_code`

## Müşteri, ürün, pozisyon

### dist2k.DIM_CUSTOMER

Müşteriler.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **customer_code** (anahtar) | nvarchar(30) |  | Müşteri kodu |
| registered_name | nvarchar(200) |  | Resmî unvan |
| tax_number | nvarchar(20) | evet | Vergi numarası |
| license_number | nvarchar(30) | evet | Ruhsat numarası |

### dist2k.DIM_PRODUCT

Ürünler.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **product_code** (anahtar) | nvarchar(20) |  | Ürün kodu |
| sequence_no | int |  | Listeleme sırası |
| description | nvarchar(100) |  | Ürün adı |
| product_id | int |  | Ürünün kısa numarası; satırlar bununla bağlanır |

- Aynı `product_id` ikinci kez girilemez

### dist2k.DIM_POSITION

Pozisyonlar.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **position_code** (anahtar) | nvarchar(20) |  | Pozisyon kodu |
| description | nvarchar(100) |  | Pozisyonun adı |

### dbo.PositionRepresentativeMap

Pozisyonun temsilcisi ve Netsis’teki personel carisi.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **PositionCode** (anahtar) | nvarchar(64) |  | Pozisyon kodu |
| RepresentativeName | nvarchar(128) |  | Temsilcinin adı |
| PhoneNumber | nvarchar(32) | evet | Telefonu |
| UpdatedBy | nvarchar(64) | evet | Son değiştiren kullanıcı |
| UpdatedAt | datetime2(0) |  | Son değişiklik zamanı (UTC) |
| CariKod | nvarchar(15) | evet | Açık/fazlanın yazılacağı personel cari kodu |
| CariAd | nvarchar(100) | evet | Personel carisinin adı |

## Hesap kapatma (mutabakat)

### dbo.Mutabakat

Bir pozisyonun bir günlük hesabı.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **SourceFileDate** (anahtar) | date |  | Satış dosyasının günü |
| **DepotCode** (anahtar) | nvarchar(32) |  | Depo kodu (DIST2F, DIST2K, DIST28) |
| **PositionCode** (anahtar) | nvarchar(64) |  | Pozisyon kodu |
| Mode | nvarchar(8) |  | Teslim biçimi: NAKIT, BANKA, KARMA |
| TorbaTutari | decimal(18,4) |  | Temsilciden beklenen tutar |
| EnteredAmount | decimal(18,4) |  | Teslim edilen toplam (nakit + banka) |
| AdjustmentAmount | decimal(18,4) |  | Düzeltmelerin toplamı |
| DiffAmount | decimal(18,4) |  | Kalan fark |
| CashJson | nvarchar(MAX) | evet | Banknot dökümü |
| BankName | nvarchar(64) | evet | Banka (ilk dekont) |
| BankDepositAmount | decimal(18,4) | evet | Bankaya yatan toplam |
| DekontNo | nvarchar(64) | evet | Dekont numarası (ilk dekont) |
| AdjustmentsJson | nvarchar(MAX) | evet | Düzeltmeler: ACIK, FAZLA, GELMEYEN_HAVALE_NAKIT, HATALI_TAHSILAT, DIGER |
| Status | nvarchar(16) |  | DRAFT = taslak, COMPLETED = kapalı |
| CreatedBy | nvarchar(64) | evet | Oluşturan kullanıcı |
| CreatedAt | datetime2(0) |  | Oluşturma zamanı (UTC) |
| UpdatedBy | nvarchar(64) | evet | Son değiştiren kullanıcı |
| UpdatedAt | datetime2(0) |  | Son değişiklik zamanı (UTC) |
| CompletedBy | nvarchar(64) | evet | Kapatan kullanıcı |
| CompletedAt | datetime2(0) | evet | Kapanma zamanı (UTC) |
| BankReceiptDateTime | datetime2(0) | evet | Dekont zamanı (ilk dekont) |
| BankExplanation | nvarchar(512) | evet | Banka açıklaması (ilk dekont) |
| YenidenKaydet | bit |  | 1 ise veri sonradan değişti, hesap yeniden kaydedilmeli |
| TemsilciGirdi | bit |  | Hesabı temsilci mi girdi |
| OnayIstendi | datetime2(0) | evet | Temsilcinin onaya gönderdiği an |
| OnayIsteyen | nvarchar(64) | evet | Onaya gönderen |
| GeriNedeni | nvarchar(400) | evet | Muhasebenin geri gönderme nedeni |
| GeriGonderen | nvarchar(64) | evet | Geri gönderen |
| DekontlarJson | nvarchar(MAX) | evet | Bütün dekontlar |

### dbo.MutabakatArchive

Hesabın kaydedilme, kapanma ve yeniden açılma geçmişi.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **ArchiveId** (anahtar) | bigint |  | Sıra numarası |
| SourceFileDate | date |  | Satış dosyasının günü |
| DepotCode | nvarchar(32) |  | Depo kodu (DIST2F, DIST2K, DIST28) |
| PositionCode | nvarchar(64) |  | Pozisyon kodu |
| Action | nvarchar(16) |  | SAVE, COMPLETE, REOPEN |
| SnapshotJson | nvarchar(MAX) |  | Hesabın o andaki hali |
| CreatedBy | nvarchar(64) | evet | Oluşturan kullanıcı |
| CreatedAt | datetime2(0) |  | Oluşturma zamanı (UTC) |

### dbo.MutabakatCashReceiptUsage

Hesapta kullanılan sayım fişi (hesap başına tek fiş, eski biçim).

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **SourceFileDate** (anahtar) | date |  | Satış dosyasının günü |
| **DepotCode** (anahtar) | nvarchar(32) |  | Depo kodu (DIST2F, DIST2K, DIST28) |
| **PositionCode** (anahtar) | nvarchar(64) |  | Pozisyon kodu |
| DeviceIp | nvarchar(128) |  | Para sayma cihazının adresi |
| ReceiptId | nvarchar(64) |  | Cihazdaki sayım fişinin numarası; bir fiş yalnızca bir kez kullanılabilir |
| ReceiptDateTime | datetime2(0) | evet | Sayımın zamanı |
| AutoNo | nvarchar(64) | evet | Cihazın verdiği sıra numarası |
| SelectedBy | nvarchar(64) | evet | Fişi seçen kullanıcı |
| SelectedAt | datetime2(0) |  | Seçilme zamanı (UTC) |

- Aynı `DeviceIp + ReceiptId` ikinci kez girilemez

### dbo.MutabakatCashReceiptUsageItems

Hesapta kullanılan sayım fişleri (birden çok olabilir).

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **SourceFileDate** (anahtar) | date |  | Satış dosyasının günü |
| **DepotCode** (anahtar) | nvarchar(32) |  | Depo kodu (DIST2F, DIST2K, DIST28) |
| **PositionCode** (anahtar) | nvarchar(64) |  | Pozisyon kodu |
| **DeviceIp** (anahtar) | nvarchar(128) |  | Para sayma cihazının adresi |
| **ReceiptId** (anahtar) | nvarchar(64) |  | Cihazdaki sayım fişinin numarası; bir fiş yalnızca bir kez kullanılabilir |
| ReceiptDateTime | datetime2(0) | evet | Sayımın zamanı |
| AutoNo | nvarchar(64) | evet | Cihazın verdiği sıra numarası |
| SelectedBy | nvarchar(64) | evet | Fişi seçen kullanıcı |
| SelectedAt | datetime2(0) |  | Seçilme zamanı (UTC) |

- Aynı `DeviceIp + ReceiptId` ikinci kez girilemez

### dbo.InvoiceAllocations

Faturanın elle değiştirilen ödeme dağılımı.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **InvoiceCode** (anahtar) | nvarchar(64) |  | Fatura kodu |
| AllocationsJson | nvarchar(MAX) |  | Ödeme tipi ve tutarları |
| UpdatedBy | nvarchar(64) | evet | Son değiştiren kullanıcı |
| UpdatedAt | datetime2(0) |  | Son değişiklik zamanı (UTC) |

### dbo.PaymentAllocations

Tahsilatın elle değiştirilen ödeme dağılımı.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **PaymentKey** (anahtar) | nvarchar(300) |  | Tahsilatın anahtarı |
| AllocationsJson | nvarchar(MAX) |  | Ödeme tipi ve tutarları |
| UpdatedBy | nvarchar(64) | evet | Son değiştiren kullanıcı |
| UpdatedAt | datetime2(0) |  | Son değişiklik zamanı (UTC) |

### dbo.AllocationEdits

Ödeme tipi değişikliklerinin geçmişi.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **Id** (anahtar) | bigint |  | Sıra numarası |
| EntityType | nvarchar(16) |  | invoice = fatura, payment = tahsilat |
| EntityKey | nvarchar(300) |  | Değişen kaydın anahtarı |
| FromJson | nvarchar(MAX) | evet | Önceki dağılım |
| ToJson | nvarchar(MAX) |  | Yeni dağılım |
| ChangedBy | nvarchar(64) | evet | Değiştiren |
| ChangedAt | datetime2(0) |  | Değişiklik zamanı (UTC) |

## Netsis aktarımı

### dbo.NetsisAyar

Netsis ayarları; tek satırdır.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **Id** (anahtar) | int |  | Her zaman 1 |
| AyarJson | nvarchar(MAX) |  | Şirket, depoların şube/kasa/hesap kodları, ödeme kodları |
| UpdatedBy | nvarchar(64) |  | Son değiştiren kullanıcı |
| UpdatedAt | datetime2(0) |  | Son değişiklik zamanı (UTC) |

### dbo.NetsisKontrol

Pozisyonun son Netsis kontrolü.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **FileDate** (anahtar) | date |  | Satış dosyasının günü |
| **DepotCode** (anahtar) | nvarchar(32) |  | Depo kodu (DIST2F, DIST2K, DIST28) |
| **PositionCode** (anahtar) | nvarchar(64) |  | Pozisyon kodu |
| Sirket | nvarchar(64) |  | Netsis veritabanının adı (ör. TEST2026) |
| Imza | char(64) |  | Kontrol anındaki verinin özeti; değişirse sonuç eskimiştir |
| SonucJson | nvarchar(MAX) |  | Kontrol sonucu |
| Kullanici | nvarchar(64) |  | İşlemi yapan kullanıcı |
| Zaman | datetime2(0) |  | Kayıt zamanı (UTC) |

### dbo.NetsisAktarim

Aktarım ve geri alma işleri.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **Id** (anahtar) | int |  | İş numarası |
| Tur | varchar(10) |  | AKTAR, GERIAL |
| Sirket | nvarchar(64) |  | Netsis veritabanının adı (ör. TEST2026) |
| FileDate | date |  | Satış dosyasının günü |
| DepotCode | nvarchar(32) |  | Depo kodu (DIST2F, DIST2K, DIST28) |
| PositionCode | nvarchar(64) |  | Pozisyon kodu |
| Durum | varchar(12) |  | SIRADA, SURUYOR, TAMAM, EKSIK, HATA, YARIDA, GERIALINDI |
| Uyarililar | bit |  | Uyarılı belgeler de yazılsın mı |
| Toplam | int | evet | Belge sayısı |
| Mesaj | nvarchar(1000) | evet | Sonuç ya da hata açıklaması |
| Gerekce | nvarchar(400) | evet | Kullanıcının yazdığı gerekçe |
| SubeJson | nvarchar(MAX) |  | İş başlarken geçerli olan şube ayarı |
| Kullanici | nvarchar(64) |  | İşlemi yapan kullanıcı |
| Baslangic | datetime2(0) |  | Başlama zamanı (UTC) |
| Bitis | datetime2(0) | evet | Bitiş zamanı (UTC) |

### dbo.NetsisAktarimBelge

Netsis’e yazılan her belgenin son durumu.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **Sirket** (anahtar) | nvarchar(64) |  | Netsis veritabanının adı (ör. TEST2026) |
| **FileDate** (anahtar) | date |  | Satış dosyasının günü |
| **DepotCode** (anahtar) | nvarchar(32) |  | Depo kodu (DIST2F, DIST2K, DIST28) |
| **PositionCode** (anahtar) | nvarchar(64) |  | Pozisyon kodu |
| **Tur** (anahtar) | varchar(12) |  | fatura, nakit, tahsilat, duzeltme |
| **BelgeNo** (anahtar) | nvarchar(30) |  | Netsis’teki belge numarası |
| **CariKod** (anahtar) | nvarchar(30) |  | Netsis cari kodu |
| CariAd | nvarchar(200) | evet | Cari adı |
| Tutar | decimal(18,2) |  | Belge tutarı |
| Kasa | decimal(18,2) |  | Kasaya giren tutar |
| Durum | varchar(12) |  | YAZILIYOR, YAZILDI, KAYITLI, ATLANDI, HATA, BASARISIZ, GERIALINDI |
| Mesaj | nvarchar(1000) | evet | Açıklama |
| AktarimId | int |  | NetsisAktarim iş numarası (veritabanı bağı yok) |
| Zaman | datetime2(0) |  | Kayıt zamanı (UTC) |

## Nakit ve Loomis

### dbo.NakitBaslangic

Depodaki nakdin sayılmaya başladığı gün ve tutar.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **DepotCode** (anahtar) | nvarchar(32) |  | Depo kodu (DIST2F, DIST2K, DIST28) |
| Tarih | date |  | Başlangıç günü |
| Tutar | decimal(18,2) |  | O günün başındaki nakit |
| Giren | nvarchar(64) |  | Giren kullanıcı |
| Zaman | datetime2(0) |  | Kayıt zamanı (UTC) |

### dbo.LoomisGonderim

Loomis’e teslim edilen nakit. Geri alınan gönderim silinmez.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **Id** (anahtar) | int |  | Gönderim numarası |
| DepotCode | nvarchar(32) |  | Depo kodu (DIST2F, DIST2K, DIST28) |
| Tarih | date |  | Teslim günü |
| FisNo | nvarchar(50) | evet | Loomis fiş numarası |
| Aciklama | nvarchar(200) | evet | Açıklama |
| Toplam | decimal(18,2) |  | Toplam tutar |
| Gonderen | nvarchar(64) |  | Kaydeden kullanıcı |
| Zaman | datetime2(0) |  | Kayıt zamanı (UTC) |
| Iptal | bit |  | 1 ise geri alındı |
| IptalEden | nvarchar(64) | evet | Geri alan |
| IptalZamani | datetime2(0) | evet | Geri alma zamanı (UTC) |
| IptalNedeni | nvarchar(400) | evet | Geri alma nedeni |

### dbo.LoomisGonderimSatir

Gönderimin içindeki pozisyon günleri.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **GonderimId** (anahtar) | int |  | Bağlı olduğu gönderim |
| **FileDate** (anahtar) | date |  | Satış dosyasının günü |
| DepotCode | nvarchar(32) |  | Depo kodu (DIST2F, DIST2K, DIST28) |
| **PositionCode** (anahtar) | nvarchar(64) |  | Pozisyon kodu |
| Tutar | decimal(18,2) |  | Pozisyonun o günkü nakdi |
| Iptal | bit |  | 1 ise gönderim geri alındı |

- `GonderimId` → `dbo.LoomisGonderim.Id`
- Aynı `FileDate + DepotCode + PositionCode` ikinci kez girilemez (yalnızca `([Iptal]=(0))` olanlarda)

## İptal e-Faturalar

### dbo.IptalFaturaDurum

İptal e-Faturaya elle eklenen durum. Geçmiş silinmez, geçerli olan en son satırdır.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **Id** (anahtar) | int |  | Sıra numarası |
| FaturaNo | nvarchar(64) |  | Resmî fatura numarası |
| Durum | varchar(20) | evet | IADE_KESILDI: faturaya iade kesildi, GIB_IPTAL: GİB üzerinden iptal edildi, boş: durum kaldırıldı |
| Ekleyen | nvarchar(64) |  | Ekleyen kullanıcı |
| Zaman | datetime2(0) |  | Ekleme zamanı (UTC) |

### dbo.IptalFaturaElogo

Faturanın son e-Logo sorgusundaki durumu: alıcının yanıtı ve varsa iptal bilgisi.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **FaturaNo** (anahtar) | nvarchar(64) |  | Resmî fatura numarası |
| Iptal | bit |  | 1: e-Logo’da iptal edilmiş, 0: değil |
| Ettn | nvarchar(64) | evet | Faturanın ETTN’si |
| Neden | tinyint | evet | 1: KEP, 2: noter, 3: GİB Portal |
| Aciklama | nvarchar(400) | evet | e-Logo’daki açıklama |
| IptalGunu | date | evet | İptal günü |
| Sorgulayan | nvarchar(64) |  | Sorgulayan kullanıcı |
| Zaman | datetime2(0) |  | Sorgu zamanı (UTC) |
| Bulundu | bit | evet | 1: e-Logo’da var, 0: yok, boş: alıcı yanıtı henüz sorulmadı |
| Yanit | tinyint | evet | Alıcının yanıtı. 0: yok, 1: kabul, 2: red, 3: 8 gün geçtiği için otomatik kabul, 4: iade edilmiş ya da temel fatura, boş: öğrenilemedi |
| BelgeKodu | int | evet | GİB durum kodu (1300: tamamlandı) |
| BelgeAciklama | nvarchar(400) | evet | GİB durum açıklaması ya da yanıtın öğrenilememe nedeni |

## Fatura Kontrol

### dbo.ElogoBelge

e-Logo’dan öğrenilen giden e-Fatura ve e-Arşiv belgeleri.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **Ettn** (anahtar) | nvarchar(64) |  | Belgenin ETTN’si |
| FaturaNo | nvarchar(64) |  | Resmî fatura numarası |
| Tur | varchar(10) |  | E_FATURA ya da E_ARSIV |
| Gun | date |  | Belge günü |
| Kod | int | evet | e-Logo durum kodu (1300: tamamlandı) |
| Aciklama | nvarchar(400) | evet | Durum açıklaması |
| Iptal | bit |  | 1 ise e-Logo’da iptal |
| Zaman | datetime2(0) |  | Son sorgu zamanı (UTC) |

### dbo.ElogoTarama

Hangi günün belgeleri e-Logo’dan ne zaman tarandı.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **Gun** (anahtar) | date |  | Taranan gün |
| Belge | int |  | O günün e-Logo’daki belge sayısı |
| Zaman | datetime2(0) |  | Taramanın bittiği an (UTC) |

## Ayar ve kayıt

### dbo.AppSettings

Genel ayarlar (ör. mutabakatta izin verilen fark).

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **SettingKey** (anahtar) | nvarchar(64) |  | Ayarın adı |
| SettingValue | nvarchar(256) | evet | Değeri |
| UpdatedBy | nvarchar(64) | evet | Son değiştiren kullanıcı |
| UpdatedAt | datetime2(0) |  | Son değişiklik zamanı (UTC) |

### dbo.DepotCashDeviceSettings

Deponun para sayma cihazı.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **DepotCode** (anahtar) | nvarchar(32) |  | Depo kodu (DIST2F, DIST2K, DIST28) |
| DeviceIp | nvarchar(128) |  | Cihazın adresi |
| DeviceUser | nvarchar(64) |  | Cihaz kullanıcısı |
| DevicePassword | nvarchar(128) |  | Cihaz şifresi (açık yazılı durur; yedeği paylaşmayın) |
| UpdatedBy | nvarchar(64) | evet | Son değiştiren kullanıcı |
| UpdatedAt | datetime2(0) |  | Son değişiklik zamanı (UTC) |

### dbo.UiEventLog

Ekranda görülen hata ve uyarıların kaydı.

| Alan | Tür | Boş olabilir | Açıklama |
|---|---|---|---|
| **Id** (anahtar) | int |  | Sıra numarası |
| CreatedAt | datetime2(0) |  | Oluşturma zamanı (UTC) |
| UserName | nvarchar(64) | evet | Kullanıcı adı |
| EventType | nvarchar(16) |  | Kaydın türü |
| Message | nvarchar(1024) |  | Mesaj |
| ContextJson | nvarchar(MAX) | evet | Ek bilgi |
