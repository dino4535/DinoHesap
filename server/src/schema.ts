import mssql from 'mssql'
import { faturaSatiriKur } from './faturaSatiri.js'

const suren = new WeakMap<mssql.ConnectionPool, Promise<void>>()

/** Uygulamanın kendi veritabanını (DinoHesap) kurar ve günceller. Tekrar çalıştırmak güvenlidir. */
export function ensureSchema(pool: mssql.ConnectionPool): Promise<void> {
  // Aynı anda gelen istekler tek kurulumu bekler; ikisi birden sütun eklerse biri hata alır.
  let is = suren.get(pool)
  if (!is) {
    is = semayiKur(pool).finally(() => suren.delete(pool))
    suren.set(pool, is)
  }
  return is
}

async function semayiKur(pool: mssql.ConnectionPool) {
  const r = await pool.request().batch(`
IF OBJECT_ID('dbo.Users', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.Users (
    Id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    UserName NVARCHAR(64) NOT NULL UNIQUE,
    PasswordSalt VARBINARY(16) NOT NULL,
    PasswordHash VARBINARY(32) NOT NULL,
    IsAdmin BIT NOT NULL CONSTRAINT DF_Users_IsAdmin DEFAULT (0),
    IsActive BIT NOT NULL CONSTRAINT DF_Users_IsActive DEFAULT (1),
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Users_CreatedAt DEFAULT (SYSUTCDATETIME())
  );
END

IF COL_LENGTH('dbo.Users', 'IsAdmin') IS NULL
BEGIN
  ALTER TABLE dbo.Users ADD IsAdmin BIT NOT NULL CONSTRAINT DF_Users_IsAdmin DEFAULT (0);
END

-- Şifrenin verildiği an (epoch ms); daha önce açılmış oturumlar geçersizdir.
IF COL_LENGTH('dbo.Users', 'SifreZamani') IS NULL
  ALTER TABLE dbo.Users ADD SifreZamani BIGINT NULL;

IF COL_LENGTH('dbo.Users', 'RoleCode') IS NULL
BEGIN
  ALTER TABLE dbo.Users ADD RoleCode NVARCHAR(32) NULL;
END

IF COL_LENGTH('dbo.Users', 'RoleCode') IS NOT NULL
BEGIN
  EXEC(N'
UPDATE dbo.Users
SET RoleCode = CASE WHEN IsAdmin = 1 THEN ''ADMIN'' ELSE ''SHEF'' END
WHERE RoleCode IS NULL OR LTRIM(RTRIM(RoleCode)) = '''';
');
END

IF COL_LENGTH('dbo.Users', 'RoleCode') IS NOT NULL
BEGIN
  EXEC(N'
UPDATE dbo.Users
SET IsAdmin = 1, RoleCode = ''ADMIN''
WHERE UserName = ''hk_admin'';
');
END

IF OBJECT_ID('dbo.UserScreenPermissions', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.UserScreenPermissions (
    UserName NVARCHAR(64) NOT NULL PRIMARY KEY,
    CanMain BIT NOT NULL CONSTRAINT DF_UserScreenPermissions_CanMain DEFAULT (1),
    CanMutabakat BIT NOT NULL CONSTRAINT DF_UserScreenPermissions_CanMutabakat DEFAULT (1),
    CanBayiHavaleMatch BIT NOT NULL CONSTRAINT DF_UserScreenPermissions_CanBayiHavaleMatch DEFAULT (1),
    CanPositionRepresentative BIT NOT NULL CONSTRAINT DF_UserScreenPermissions_CanPositionRepresentative DEFAULT (1),
    CanUserAdmin BIT NOT NULL CONSTRAINT DF_UserScreenPermissions_CanUserAdmin DEFAULT (0),
    UpdatedBy NVARCHAR(64) NULL,
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_UserScreenPermissions_UpdatedAt DEFAULT (SYSUTCDATETIME())
  );
END

MERGE dbo.UserScreenPermissions WITH (HOLDLOCK) AS t
USING (
  SELECT
    UserName,
    CAST(1 AS BIT) AS CanMain,
    CAST(1 AS BIT) AS CanMutabakat,
    CAST(1 AS BIT) AS CanBayiHavaleMatch,
    CAST(1 AS BIT) AS CanPositionRepresentative,
    CASE WHEN IsAdmin = 1 THEN CAST(1 AS BIT) ELSE CAST(0 AS BIT) END AS CanUserAdmin
  FROM dbo.Users
) AS s
ON t.UserName = s.UserName
WHEN NOT MATCHED BY TARGET THEN
  INSERT (UserName, CanMain, CanMutabakat, CanBayiHavaleMatch, CanPositionRepresentative, CanUserAdmin)
  VALUES (s.UserName, s.CanMain, s.CanMutabakat, s.CanBayiHavaleMatch, s.CanPositionRepresentative, s.CanUserAdmin);

IF OBJECT_ID('dbo.AppSettings', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.AppSettings (
    SettingKey NVARCHAR(64) NOT NULL PRIMARY KEY,
    SettingValue NVARCHAR(256) NULL,
    UpdatedBy NVARCHAR(64) NULL,
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_AppSettings_UpdatedAt DEFAULT (SYSUTCDATETIME())
  );
END

MERGE dbo.AppSettings WITH (HOLDLOCK) AS t
USING (
  SELECT 'MutabakatDiffLimitTl' AS SettingKey, '0.01' AS SettingValue
) AS s
ON t.SettingKey = s.SettingKey
WHEN NOT MATCHED THEN
  INSERT (SettingKey, SettingValue)
  VALUES (s.SettingKey, s.SettingValue);

IF OBJECT_ID('dbo.DepotCashDeviceSettings', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.DepotCashDeviceSettings (
    DepotCode NVARCHAR(32) NOT NULL PRIMARY KEY,
    DeviceIp NVARCHAR(128) NOT NULL,
    DeviceUser NVARCHAR(64) NOT NULL,
    DevicePassword NVARCHAR(128) NOT NULL,
    UpdatedBy NVARCHAR(64) NULL,
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_DepotCashDeviceSettings_UpdatedAt DEFAULT (SYSUTCDATETIME())
  );
END

IF OBJECT_ID('dbo.MutabakatCashReceiptUsage', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.MutabakatCashReceiptUsage (
    SourceFileDate DATE NOT NULL,
    DepotCode NVARCHAR(32) NOT NULL,
    PositionCode NVARCHAR(64) NOT NULL,
    DeviceIp NVARCHAR(128) NOT NULL,
    ReceiptId NVARCHAR(64) NOT NULL,
    ReceiptDateTime DATETIME2(0) NULL,
    AutoNo NVARCHAR(64) NULL,
    SelectedBy NVARCHAR(64) NULL,
    SelectedAt DATETIME2(0) NOT NULL CONSTRAINT DF_MutabakatCashReceiptUsage_SelectedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT PK_MutabakatCashReceiptUsage PRIMARY KEY (SourceFileDate, DepotCode, PositionCode),
    CONSTRAINT UQ_MutabakatCashReceiptUsage_DeviceReceipt UNIQUE (DeviceIp, ReceiptId)
  );
END

IF OBJECT_ID('dbo.MutabakatCashReceiptUsage', 'U') IS NOT NULL
   AND NOT EXISTS (
     SELECT 1
     FROM sys.key_constraints
     WHERE [name] = 'UQ_MutabakatCashReceiptUsage_DeviceReceipt'
       AND [parent_object_id] = OBJECT_ID('dbo.MutabakatCashReceiptUsage')
   )
BEGIN
  ALTER TABLE dbo.MutabakatCashReceiptUsage
    ADD CONSTRAINT UQ_MutabakatCashReceiptUsage_DeviceReceipt UNIQUE (DeviceIp, ReceiptId);
END

IF OBJECT_ID('dbo.MutabakatCashReceiptUsageItems', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.MutabakatCashReceiptUsageItems (
    SourceFileDate DATE NOT NULL,
    DepotCode NVARCHAR(32) NOT NULL,
    PositionCode NVARCHAR(64) NOT NULL,
    DeviceIp NVARCHAR(128) NOT NULL,
    ReceiptId NVARCHAR(64) NOT NULL,
    ReceiptDateTime DATETIME2(0) NULL,
    AutoNo NVARCHAR(64) NULL,
    SelectedBy NVARCHAR(64) NULL,
    SelectedAt DATETIME2(0) NOT NULL CONSTRAINT DF_MutabakatCashReceiptUsageItems_SelectedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT PK_MutabakatCashReceiptUsageItems PRIMARY KEY (SourceFileDate, DepotCode, PositionCode, DeviceIp, ReceiptId),
    CONSTRAINT UQ_MutabakatCashReceiptUsageItems_DeviceReceipt UNIQUE (DeviceIp, ReceiptId)
  );
END

IF OBJECT_ID('dbo.MutabakatCashReceiptUsageItems', 'U') IS NOT NULL
   AND NOT EXISTS (
     SELECT 1
     FROM sys.key_constraints
     WHERE [name] = 'UQ_MutabakatCashReceiptUsageItems_DeviceReceipt'
       AND [parent_object_id] = OBJECT_ID('dbo.MutabakatCashReceiptUsageItems')
   )
BEGIN
  ALTER TABLE dbo.MutabakatCashReceiptUsageItems
    ADD CONSTRAINT UQ_MutabakatCashReceiptUsageItems_DeviceReceipt UNIQUE (DeviceIp, ReceiptId);
END

IF OBJECT_ID('dbo.UiEventLog', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.UiEventLog (
    Id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_UiEventLog_CreatedAt DEFAULT (SYSUTCDATETIME()),
    UserName NVARCHAR(64) NULL,
    EventType NVARCHAR(16) NOT NULL,
    Message NVARCHAR(1024) NOT NULL,
    ContextJson NVARCHAR(MAX) NULL
  );
END

IF OBJECT_ID('dbo.ImportFiles', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.ImportFiles (
    Id INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    FileName NVARCHAR(260) NOT NULL UNIQUE,
    FileDate DATE NULL,
    DepotCode NVARCHAR(32) NULL,
    DepotCodeParsed NVARCHAR(32) NULL,
    DepotCodeSelected NVARCHAR(32) NULL,
    ImportedAt DATETIME2(0) NOT NULL CONSTRAINT DF_ImportFiles_ImportedAt DEFAULT (SYSUTCDATETIME()),
    InvoiceCount INT NOT NULL,
    PaymentCount INT NOT NULL
  );
END

IF COL_LENGTH('dbo.ImportFiles', 'DepotCodeParsed') IS NULL
BEGIN
  ALTER TABLE dbo.ImportFiles ADD DepotCodeParsed NVARCHAR(32) NULL;
END

IF COL_LENGTH('dbo.ImportFiles', 'DepotCodeSelected') IS NULL
BEGIN
  ALTER TABLE dbo.ImportFiles ADD DepotCodeSelected NVARCHAR(32) NULL;
END

IF COL_LENGTH('dbo.ImportFiles', 'JsonId') IS NULL
BEGIN
  ALTER TABLE dbo.ImportFiles ADD JsonId NVARCHAR(64) NULL;
END

IF COL_LENGTH('dbo.ImportFiles', 'JsonId') IS NOT NULL
   AND EXISTS (
     SELECT 1
     FROM sys.columns c
     JOIN sys.types t ON t.user_type_id = c.user_type_id
     WHERE c.object_id = OBJECT_ID('dbo.ImportFiles')
       AND c.name = 'JsonId'
       AND t.name NOT IN ('nvarchar')
   )
BEGIN
  IF COL_LENGTH('dbo.ImportFiles', 'JsonId2') IS NULL
  BEGIN
    EXEC(N'ALTER TABLE dbo.ImportFiles ADD JsonId2 NVARCHAR(64) NULL;');
  END

  EXEC(N'UPDATE dbo.ImportFiles SET JsonId2 = CONVERT(NVARCHAR(64), JsonId) WHERE JsonId IS NOT NULL;');

  EXEC(N'ALTER TABLE dbo.ImportFiles DROP COLUMN JsonId;');
  EXEC sp_rename 'dbo.ImportFiles.JsonId2', 'JsonId', 'COLUMN';
END

IF COL_LENGTH('dbo.ImportFiles', 'JsonRowCount') IS NULL
BEGIN
  ALTER TABLE dbo.ImportFiles ADD JsonRowCount INT NULL;
END

IF COL_LENGTH('dbo.ImportFiles', 'JsonModDate') IS NULL
BEGIN
  ALTER TABLE dbo.ImportFiles ADD JsonModDate DATETIME2(0) NULL;
END

IF OBJECT_ID('dbo.InvoiceAllocations', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.InvoiceAllocations (
    InvoiceCode NVARCHAR(64) NOT NULL PRIMARY KEY,
    AllocationsJson NVARCHAR(MAX) NOT NULL,
    UpdatedBy NVARCHAR(64) NULL,
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_InvoiceAllocations_UpdatedAt DEFAULT (SYSUTCDATETIME())
  );
END

IF OBJECT_ID('dbo.InvoiceAllocations', 'U') IS NOT NULL
   AND EXISTS (
     SELECT 1
     FROM sys.foreign_keys
     WHERE name = 'FK_InvoiceAllocations_Invoices'
       AND parent_object_id = OBJECT_ID('dbo.InvoiceAllocations')
   )
BEGIN
  ALTER TABLE dbo.InvoiceAllocations DROP CONSTRAINT FK_InvoiceAllocations_Invoices;
END

IF OBJECT_ID('dbo.PaymentAllocations', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.PaymentAllocations (
    PaymentKey NVARCHAR(300) NOT NULL PRIMARY KEY,
    AllocationsJson NVARCHAR(MAX) NOT NULL,
    UpdatedBy NVARCHAR(64) NULL,
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_PaymentAllocations_UpdatedAt DEFAULT (SYSUTCDATETIME())
  );
END

IF OBJECT_ID('dbo.AllocationEdits', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.AllocationEdits (
    Id BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    EntityType NVARCHAR(16) NOT NULL,
    EntityKey NVARCHAR(300) NOT NULL,
    FromJson NVARCHAR(MAX) NULL,
    ToJson NVARCHAR(MAX) NOT NULL,
    ChangedBy NVARCHAR(64) NULL,
    ChangedAt DATETIME2(0) NOT NULL CONSTRAINT DF_AllocationEdits_ChangedAt DEFAULT (SYSUTCDATETIME())
  );
END

IF OBJECT_ID('dbo.Mutabakat', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.Mutabakat (
    SourceFileDate DATE NOT NULL,
    DepotCode NVARCHAR(32) NOT NULL,
    PositionCode NVARCHAR(64) NOT NULL,
    Mode NVARCHAR(8) NOT NULL,
    TorbaTutari DECIMAL(18,4) NOT NULL,
    EnteredAmount DECIMAL(18,4) NOT NULL,
    AdjustmentAmount DECIMAL(18,4) NOT NULL,
    DiffAmount DECIMAL(18,4) NOT NULL,
    CashJson NVARCHAR(MAX) NULL,
    BankName NVARCHAR(64) NULL,
    BankDepositAmount DECIMAL(18,4) NULL,
    DekontNo NVARCHAR(64) NULL,
    AdjustmentsJson NVARCHAR(MAX) NULL,
    Status NVARCHAR(16) NOT NULL CONSTRAINT DF_Mutabakat_Status DEFAULT ('DRAFT'),
    CreatedBy NVARCHAR(64) NULL,
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Mutabakat_CreatedAt DEFAULT (SYSUTCDATETIME()),
    UpdatedBy NVARCHAR(64) NULL,
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_Mutabakat_UpdatedAt DEFAULT (SYSUTCDATETIME()),
    CompletedBy NVARCHAR(64) NULL,
    CompletedAt DATETIME2(0) NULL,
    CONSTRAINT PK_Mutabakat PRIMARY KEY (SourceFileDate, DepotCode, PositionCode)
  );
END

IF OBJECT_ID('dbo.MutabakatArchive', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.MutabakatArchive (
    ArchiveId BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    SourceFileDate DATE NOT NULL,
    DepotCode NVARCHAR(32) NOT NULL,
    PositionCode NVARCHAR(64) NOT NULL,
    Action NVARCHAR(16) NOT NULL,
    SnapshotJson NVARCHAR(MAX) NOT NULL,
    CreatedBy NVARCHAR(64) NULL,
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_MutabakatArchive_CreatedAt DEFAULT (SYSUTCDATETIME())
  );
END

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_MutabakatArchive_Key' AND object_id = OBJECT_ID('dbo.MutabakatArchive'))
  CREATE INDEX IX_MutabakatArchive_Key ON dbo.MutabakatArchive (SourceFileDate, DepotCode, PositionCode, CreatedAt DESC);

IF COL_LENGTH('dbo.Mutabakat', 'BankReceiptDateTime') IS NULL
BEGIN
  ALTER TABLE dbo.Mutabakat ADD BankReceiptDateTime DATETIME2(0) NULL;
END
-- Temsilcinin girdiği hesap: onaya gönderilir, muhasebe onaylayınca kapanır ya da nedeniyle geri gönderilir.
IF COL_LENGTH('dbo.Mutabakat', 'OnayIstendi') IS NULL
  ALTER TABLE dbo.Mutabakat ADD
    TemsilciGirdi BIT NOT NULL CONSTRAINT DF_Mutabakat_TemsilciGirdi DEFAULT (0),
    OnayIstendi DATETIME2(0) NULL, OnayIsteyen NVARCHAR(64) NULL,
    GeriNedeni NVARCHAR(400) NULL, GeriGonderen NVARCHAR(64) NULL;

IF OBJECT_ID('dbo.KullaniciPozisyon', 'U') IS NULL
  CREATE TABLE dbo.KullaniciPozisyon (
    UserName NVARCHAR(64) NOT NULL,
    PositionCode NVARCHAR(64) NOT NULL,
    CONSTRAINT PK_KullaniciPozisyon PRIMARY KEY (UserName, PositionCode)
  );

-- Birden çok dekont; toplamı ve ilk dekont eski kolonlarda da tutulur.
IF COL_LENGTH('dbo.Mutabakat', 'DekontlarJson') IS NULL
  ALTER TABLE dbo.Mutabakat ADD DekontlarJson NVARCHAR(MAX) NULL;

IF COL_LENGTH('dbo.Mutabakat', 'BankExplanation') IS NULL
BEGIN
  ALTER TABLE dbo.Mutabakat ADD BankExplanation NVARCHAR(512) NULL;
END

IF OBJECT_ID('dbo.PositionRepresentativeMap', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.PositionRepresentativeMap (
    PositionCode NVARCHAR(64) NOT NULL PRIMARY KEY,
    RepresentativeName NVARCHAR(128) NOT NULL,
    PhoneNumber NVARCHAR(32) NULL,
    UpdatedBy NVARCHAR(64) NULL,
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_PositionRepresentativeMap_UpdatedAt DEFAULT (SYSUTCDATETIME())
  );
END

IF COL_LENGTH('dbo.PositionRepresentativeMap', 'PhoneNumber') IS NULL
BEGIN
  ALTER TABLE dbo.PositionRepresentativeMap ADD PhoneNumber NVARCHAR(32) NULL;
END

-- Boşsa role göre: plan/muhasebe ve yönetici açık, şef kapalı
IF COL_LENGTH('dbo.UserScreenPermissions', 'CanNetsisAktarim') IS NULL
  ALTER TABLE dbo.UserScreenPermissions ADD CanNetsisAktarim BIT NULL;

-- Boşsa eski kural sürer (server/src/ekranIzni.ts, izinleriCoz)
IF COL_LENGTH('dbo.UserScreenPermissions', 'CanNakit') IS NULL
  ALTER TABLE dbo.UserScreenPermissions ADD CanGunSonu BIT NULL, CanFaturaKontrol BIT NULL, CanFaturaEslestirme BIT NULL, CanIptal BIT NULL, CanNakit BIT NULL;

IF OBJECT_ID('dbo.NetsisAyar', 'U') IS NULL
  CREATE TABLE dbo.NetsisAyar (
    Id INT NOT NULL CONSTRAINT PK_NetsisAyar PRIMARY KEY CONSTRAINT CK_NetsisAyar CHECK (Id = 1),
    AyarJson NVARCHAR(MAX) NOT NULL,
    UpdatedBy NVARCHAR(64) NOT NULL,
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_NetsisAyar_Zaman DEFAULT (SYSUTCDATETIME())
  );

-- Pozisyonun son Netsis kontrolü. Imza, kontrol anındaki verinin özetidir; değişirse sonuç eskimiştir.
IF OBJECT_ID('dbo.NetsisKontrol', 'U') IS NULL
  CREATE TABLE dbo.NetsisKontrol (
    FileDate DATE NOT NULL,
    DepotCode NVARCHAR(32) NOT NULL,
    PositionCode NVARCHAR(64) NOT NULL,
    Sirket NVARCHAR(64) NOT NULL,
    Imza CHAR(64) NOT NULL,
    SonucJson NVARCHAR(MAX) NOT NULL,
    Kullanici NVARCHAR(64) NOT NULL,
    Zaman DATETIME2(0) NOT NULL CONSTRAINT DF_NetsisKontrol_Zaman DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT PK_NetsisKontrol PRIMARY KEY (FileDate, DepotCode, PositionCode)
  );

-- Netsis'e aktarım ve geri alma işleri
IF OBJECT_ID('dbo.NetsisAktarim', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.NetsisAktarim (
    Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_NetsisAktarim PRIMARY KEY,
    Tur VARCHAR(10) NOT NULL, -- AKTAR, GERIAL
    Sirket NVARCHAR(64) NOT NULL,
    FileDate DATE NOT NULL,
    DepotCode NVARCHAR(32) NOT NULL,
    PositionCode NVARCHAR(64) NOT NULL,
    Durum VARCHAR(12) NOT NULL, -- SIRADA, SURUYOR, TAMAM, EKSIK, HATA, YARIDA, GERIALINDI
    Uyarililar BIT NOT NULL CONSTRAINT DF_NetsisAktarim_Uyarililar DEFAULT (0),
    Toplam INT NULL,
    Mesaj NVARCHAR(1000) NULL,
    Gerekce NVARCHAR(400) NULL,
    SubeJson NVARCHAR(MAX) NOT NULL,
    Kullanici NVARCHAR(64) NOT NULL,
    Baslangic DATETIME2(0) NOT NULL CONSTRAINT DF_NetsisAktarim_Baslangic DEFAULT (SYSUTCDATETIME()),
    Bitis DATETIME2(0) NULL
  );
  CREATE INDEX IX_NetsisAktarim_Pozisyon ON dbo.NetsisAktarim (FileDate, DepotCode, PositionCode, Id DESC);
END

-- Belgenin son durumu. YAZILIYOR: Netsis'e gönderildi, cevabı gelmedi; yazılmış sayılıp yeniden denemede kesinleşir.
IF OBJECT_ID('dbo.NetsisAktarimBelge', 'U') IS NULL
  CREATE TABLE dbo.NetsisAktarimBelge (
    Sirket NVARCHAR(64) NOT NULL,
    FileDate DATE NOT NULL,
    DepotCode NVARCHAR(32) NOT NULL,
    PositionCode NVARCHAR(64) NOT NULL,
    Tur VARCHAR(12) NOT NULL, -- fatura, nakit, tahsilat, duzeltme
    BelgeNo NVARCHAR(30) NOT NULL,
    CariKod NVARCHAR(30) NOT NULL,
    CariAd NVARCHAR(200) NULL,
    Tutar DECIMAL(18,2) NOT NULL,
    Kasa DECIMAL(18,2) NOT NULL,
    Durum VARCHAR(12) NOT NULL, -- YAZILIYOR, YAZILDI, KAYITLI, ATLANDI, HATA, BASARISIZ, GERIALINDI
    Mesaj NVARCHAR(1000) NULL,
    AktarimId INT NOT NULL,
    Zaman DATETIME2(0) NOT NULL CONSTRAINT DF_NetsisAktarimBelge_Zaman DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT PK_NetsisAktarimBelge PRIMARY KEY (FileDate, DepotCode, PositionCode, Sirket, Tur, BelgeNo, CariKod)
  );

IF COL_LENGTH('dbo.PositionRepresentativeMap', 'CariKod') IS NULL
  ALTER TABLE dbo.PositionRepresentativeMap ADD CariKod NVARCHAR(15) NULL, CariAd NVARCHAR(100) NULL;

IF COL_LENGTH('dbo.Mutabakat', 'YenidenKaydet') IS NULL
  ALTER TABLE dbo.Mutabakat ADD YenidenKaydet BIT NOT NULL CONSTRAINT DF_Mutabakat_YenidenKaydet DEFAULT (0);

-- Yüklenen dosyaların aslı (gzip)
IF OBJECT_ID('dbo.SatisDosyasi', 'U') IS NULL
  CREATE TABLE dbo.SatisDosyasi (
    Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SatisDosyasi PRIMARY KEY,
    FileName NVARCHAR(260) NOT NULL,
    FileDate DATE NOT NULL,
    DepotCode NVARCHAR(32) NOT NULL,
    Sha256 CHAR(64) NOT NULL,
    Icerik VARBINARY(MAX) NOT NULL,
    Yukleyen NVARCHAR(64) NOT NULL,
    YuklemeZamani DATETIME2(0) NOT NULL CONSTRAINT DF_SatisDosyasi_Zaman DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT UQ_SatisDosyasi UNIQUE (FileDate, DepotCode, Sha256)
  );

-- Her pozisyonun şu anki verisi hangi dosyadan geldi
IF OBJECT_ID('dbo.SatisPozisyon', 'U') IS NULL
  CREATE TABLE dbo.SatisPozisyon (
    FileDate DATE NOT NULL,
    DepotCode NVARCHAR(32) NOT NULL,
    PositionCode NVARCHAR(64) NOT NULL,
    Ozet CHAR(64) NOT NULL,
    DosyaId INT NOT NULL CONSTRAINT FK_SatisPozisyon_Dosya REFERENCES dbo.SatisDosyasi (Id),
    Zaman DATETIME2(0) NOT NULL CONSTRAINT DF_SatisPozisyon_Zaman DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT PK_SatisPozisyon PRIMARY KEY (FileDate, DepotCode, PositionCode)
  );

IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = 'dist2k')
BEGIN
  EXEC('CREATE SCHEMA dist2k');
END

-- Depodaki nakdin sayılmaya başladığı gün ve o günün başındaki tutar
IF OBJECT_ID('dbo.NakitBaslangic', 'U') IS NULL
  CREATE TABLE dbo.NakitBaslangic (
    DepotCode NVARCHAR(32) NOT NULL CONSTRAINT PK_NakitBaslangic PRIMARY KEY,
    Tarih DATE NOT NULL,
    Tutar DECIMAL(18,2) NOT NULL,
    Giren NVARCHAR(64) NOT NULL,
    Zaman DATETIME2(0) NOT NULL CONSTRAINT DF_NakitBaslangic_Zaman DEFAULT (SYSUTCDATETIME())
  );

-- Loomis'e teslim edilen nakit. Geri alınan gönderim silinmez, Iptal = 1 olur.
IF OBJECT_ID('dbo.LoomisGonderim', 'U') IS NULL
  CREATE TABLE dbo.LoomisGonderim (
    Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_LoomisGonderim PRIMARY KEY,
    DepotCode NVARCHAR(32) NOT NULL,
    Tarih DATE NOT NULL,
    FisNo NVARCHAR(50) NULL,
    Aciklama NVARCHAR(200) NULL,
    Toplam DECIMAL(18,2) NOT NULL,
    Gonderen NVARCHAR(64) NOT NULL,
    Zaman DATETIME2(0) NOT NULL CONSTRAINT DF_LoomisGonderim_Zaman DEFAULT (SYSUTCDATETIME()),
    Iptal BIT NOT NULL CONSTRAINT DF_LoomisGonderim_Iptal DEFAULT (0),
    IptalEden NVARCHAR(64) NULL,
    IptalZamani DATETIME2(0) NULL,
    IptalNedeni NVARCHAR(400) NULL
  );

IF OBJECT_ID('dbo.LoomisGonderimSatir', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.LoomisGonderimSatir (
    GonderimId INT NOT NULL CONSTRAINT FK_LoomisSatir_Gonderim REFERENCES dbo.LoomisGonderim (Id),
    FileDate DATE NOT NULL,
    DepotCode NVARCHAR(32) NOT NULL,
    PositionCode NVARCHAR(64) NOT NULL,
    Tutar DECIMAL(18,2) NOT NULL,
    Iptal BIT NOT NULL CONSTRAINT DF_LoomisSatir_Iptal DEFAULT (0),
    CONSTRAINT PK_LoomisGonderimSatir PRIMARY KEY (GonderimId, FileDate, PositionCode)
  );
  -- Bir pozisyonun bir günü en çok bir geçerli gönderimde olabilir.
  CREATE UNIQUE INDEX UX_LoomisSatir_Gecerli ON dbo.LoomisGonderimSatir (FileDate, DepotCode, PositionCode) WHERE Iptal = 0;
END

-- İptal e-Faturaya elle eklenen durum. Satır değiştirilmez: geçerli olan en son satırdır, Durum NULL ise kaldırılmıştır.
IF OBJECT_ID('dbo.IptalFaturaDurum', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.IptalFaturaDurum (
    Id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_IptalFaturaDurum PRIMARY KEY,
    FaturaNo NVARCHAR(64) NOT NULL,
    Durum VARCHAR(20) NULL,
    Ekleyen NVARCHAR(64) NOT NULL,
    Zaman DATETIME2(0) NOT NULL CONSTRAINT DF_IptalFaturaDurum_Zaman DEFAULT (SYSUTCDATETIME())
  );
  CREATE INDEX IX_IptalFaturaDurum_FaturaNo ON dbo.IptalFaturaDurum (FaturaNo, Id);
END

-- Son e-Logo sorgusunun sonucu. Iptal = 0: sorgulandı, e-Logo'da iptal değil.
IF OBJECT_ID('dbo.IptalFaturaElogo', 'U') IS NULL
  CREATE TABLE dbo.IptalFaturaElogo (
    FaturaNo NVARCHAR(64) NOT NULL CONSTRAINT PK_IptalFaturaElogo PRIMARY KEY,
    Iptal BIT NOT NULL,
    Ettn NVARCHAR(64) NULL,
    Neden TINYINT NULL,
    Aciklama NVARCHAR(400) NULL,
    IptalGunu DATE NULL,
    Sorgulayan NVARCHAR(64) NOT NULL,
    Zaman DATETIME2(0) NOT NULL CONSTRAINT DF_IptalFaturaElogo_Zaman DEFAULT (SYSUTCDATETIME())
  );

-- Bulundu boşsa alıcı yanıtı henüz sorulmamıştır. Yanit: 0 yok, 1 kabul, 2 red, 3 otomatik kabul, 4 iade edilmiş ya da temel fatura
IF COL_LENGTH('dbo.IptalFaturaElogo', 'Bulundu') IS NULL
  ALTER TABLE dbo.IptalFaturaElogo ADD Bulundu BIT NULL, Yanit TINYINT NULL, BelgeKodu INT NULL, BelgeAciklama NVARCHAR(400) NULL;

-- Fatura Kontrol: e-Logo'dan öğrenilen giden belgeler ve hangi günün ne zaman tarandığı
IF OBJECT_ID('dbo.ElogoBelge', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.ElogoBelge (
    Ettn NVARCHAR(64) NOT NULL CONSTRAINT PK_ElogoBelge PRIMARY KEY,
    FaturaNo NVARCHAR(64) NOT NULL,
    Tur VARCHAR(10) NOT NULL,
    Gun DATE NOT NULL,
    Kod INT NULL,
    Aciklama NVARCHAR(400) NULL,
    Iptal BIT NOT NULL,
    Zaman DATETIME2(0) NOT NULL CONSTRAINT DF_ElogoBelge_Zaman DEFAULT (SYSUTCDATETIME())
  );
  CREATE INDEX IX_ElogoBelge_FaturaNo ON dbo.ElogoBelge (FaturaNo) INCLUDE (Kod, Aciklama, Iptal, Zaman);
END

IF OBJECT_ID('dbo.ElogoTarama', 'U') IS NULL
  CREATE TABLE dbo.ElogoTarama (
    Gun DATE NOT NULL CONSTRAINT PK_ElogoTarama PRIMARY KEY,
    Belge INT NOT NULL,
    Zaman DATETIME2(0) NOT NULL CONSTRAINT DF_ElogoTarama_Zaman DEFAULT (SYSUTCDATETIME())
  );

-- Fatura Eşleştirme: alıcının yanıtı (0-4) ve KEP, noter ya da GİB Portal ile iptal
IF COL_LENGTH('dbo.ElogoBelge', 'Yanit') IS NULL
  ALTER TABLE dbo.ElogoBelge ADD Yanit TINYINT NULL, KepIptal BIT NULL;
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID('dbo.ElogoBelge') AND name = 'IX_ElogoBelge_Gun')
  CREATE INDEX IX_ElogoBelge_Gun ON dbo.ElogoBelge (Gun);

IF OBJECT_ID('dbo.ElogoGelen', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.ElogoGelen (
    Ettn NVARCHAR(64) NOT NULL CONSTRAINT PK_ElogoGelen PRIMARY KEY,
    FaturaNo NVARCHAR(64) NOT NULL,
    Gun DATE NOT NULL,
    VergiNo NVARCHAR(20) NOT NULL,
    Unvan NVARCHAR(300) NOT NULL,
    Tutar DECIMAL(18,2) NOT NULL,
    ParaBirimi NVARCHAR(3) NOT NULL,
    Senaryo NVARCHAR(40) NOT NULL,
    Yanit TINYINT NULL,
    KepIptal BIT NULL,
    Zaman DATETIME2(0) NOT NULL CONSTRAINT DF_ElogoGelen_Zaman DEFAULT (SYSUTCDATETIME())
  );
  CREATE INDEX IX_ElogoGelen_Gun ON dbo.ElogoGelen (Gun);
END

IF OBJECT_ID('dbo.ElogoGelenTarama', 'U') IS NULL
  CREATE TABLE dbo.ElogoGelenTarama (
    Gun DATE NOT NULL CONSTRAINT PK_ElogoGelenTarama PRIMARY KEY,
    Zaman DATETIME2(0) NOT NULL CONSTRAINT DF_ElogoGelenTarama_Zaman DEFAULT (SYSUTCDATETIME())
  );

IF OBJECT_ID('dist2k.DIM_POSITION', 'U') IS NULL
BEGIN
  CREATE TABLE dist2k.DIM_POSITION (
    position_code NVARCHAR(20) NOT NULL,
    description NVARCHAR(100) NOT NULL,
    CONSTRAINT PK_DIM_POSITION PRIMARY KEY (position_code)
  );
END

IF OBJECT_ID('dist2k.DIM_CUSTOMER', 'U') IS NULL
BEGIN
  CREATE TABLE dist2k.DIM_CUSTOMER (
    customer_code NVARCHAR(30) NOT NULL,
    registered_name NVARCHAR(200) NOT NULL,
    tax_number NVARCHAR(20) NULL,
    license_number NVARCHAR(30) NULL,
    CONSTRAINT PK_DIM_CUSTOMER PRIMARY KEY (customer_code)
  );
END

IF OBJECT_ID('dist2k.DIM_PRODUCT', 'U') IS NULL
BEGIN
  CREATE TABLE dist2k.DIM_PRODUCT (
    product_code NVARCHAR(20) NOT NULL,
    sequence_no INT NOT NULL,
    description NVARCHAR(100) NOT NULL,
    CONSTRAINT PK_DIM_PRODUCT PRIMARY KEY (product_code)
  );
END

IF OBJECT_ID('dist2k.FACT_INVOICE', 'U') IS NULL
BEGIN
  CREATE TABLE dist2k.FACT_INVOICE (
    invoice_code NVARCHAR(60) NOT NULL,
    is_edos BIT NOT NULL CONSTRAINT DF_FACT_INVOICE_is_edos DEFAULT (0),
    legal_number NVARCHAR(64) NOT NULL,
    status CHAR(1) NOT NULL,
    sales_type NVARCHAR(20) NOT NULL,
    issue_date DATETIME2(0) NOT NULL,
    due_date DATETIME2(0) NULL,
    credit_days INT NOT NULL CONSTRAINT DF_FACT_INVOICE_credit_days DEFAULT (0),
    net_amount DECIMAL(18,4) NOT NULL CONSTRAINT DF_FACT_INVOICE_net_amount DEFAULT (0),
    outstanding_amount DECIMAL(18,4) NOT NULL CONSTRAINT DF_FACT_INVOICE_outstanding_amount DEFAULT (0),
    tax_amount DECIMAL(18,4) NOT NULL CONSTRAINT DF_FACT_INVOICE_tax_amount DEFAULT (0),
    total_discount DECIMAL(18,4) NOT NULL CONSTRAINT DF_FACT_INVOICE_total_discount DEFAULT (0),
    customer_code NVARCHAR(30) NOT NULL,
    position_code NVARCHAR(20) NOT NULL,
    source_file_name NVARCHAR(260) NULL,
    source_file_date DATE NULL,
    source_depot_code NVARCHAR(32) NULL,
    CONSTRAINT PK_FACT_INVOICE PRIMARY KEY (invoice_code),
    CONSTRAINT FK_INV_CUSTOMER FOREIGN KEY (customer_code) REFERENCES dist2k.DIM_CUSTOMER(customer_code),
    CONSTRAINT FK_INV_POSITION FOREIGN KEY (position_code) REFERENCES dist2k.DIM_POSITION(position_code)
  );
END

IF OBJECT_ID('dist2k.FACT_INVOICE', 'U') IS NOT NULL
   AND COL_LENGTH('dist2k.FACT_INVOICE', 'legal_number') IS NOT NULL
   AND COL_LENGTH('dist2k.FACT_INVOICE', 'legal_number') < 128
BEGIN
  ALTER TABLE dist2k.FACT_INVOICE ALTER COLUMN legal_number NVARCHAR(64) NOT NULL;
END

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_INV_CUSTOMER' AND object_id = OBJECT_ID('dist2k.FACT_INVOICE'))
  CREATE INDEX IX_INV_CUSTOMER ON dist2k.FACT_INVOICE (customer_code);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_INV_POSITION' AND object_id = OBJECT_ID('dist2k.FACT_INVOICE'))
  CREATE INDEX IX_INV_POSITION ON dist2k.FACT_INVOICE (position_code);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_INV_ISSUEDATE' AND object_id = OBJECT_ID('dist2k.FACT_INVOICE'))
  CREATE INDEX IX_INV_ISSUEDATE ON dist2k.FACT_INVOICE (issue_date);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_INV_STATUS' AND object_id = OBJECT_ID('dist2k.FACT_INVOICE'))
  CREATE INDEX IX_INV_STATUS ON dist2k.FACT_INVOICE (status);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_INV_SOURCE_DATASET' AND object_id = OBJECT_ID('dist2k.FACT_INVOICE'))
  CREATE INDEX IX_INV_SOURCE_DATASET ON dist2k.FACT_INVOICE (source_file_date, source_depot_code, position_code);

-- Fatura satırları: faturaSatiri.ts

IF OBJECT_ID('dist2k.FACT_INVOICE_PAYMENT', 'U') IS NULL
BEGIN
  CREATE TABLE dist2k.FACT_INVOICE_PAYMENT (
    payment_code NVARCHAR(300) NOT NULL,
    invoice_code NVARCHAR(60) NOT NULL,
    issue_date DATETIME2(0) NULL,
    amount DECIMAL(18,4) NOT NULL,
    paymentform_code NVARCHAR(20) NULL,
    paymentform_desc NVARCHAR(50) NULL,
    source_file_name NVARCHAR(260) NULL,
    source_file_date DATE NULL,
    source_depot_code NVARCHAR(32) NULL,
    position_code NVARCHAR(20) NULL,
    customer_code NVARCHAR(30) NULL,
    CONSTRAINT PK_FACT_INVOICE_PAYMENT PRIMARY KEY (payment_code),
    CONSTRAINT FK_PAY_INVOICE FOREIGN KEY (invoice_code) REFERENCES dist2k.FACT_INVOICE(invoice_code)
  );
END

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_FACT_INVOICE_PAYMENT_INVOICE' AND object_id = OBJECT_ID('dist2k.FACT_INVOICE_PAYMENT'))
  CREATE INDEX IX_FACT_INVOICE_PAYMENT_INVOICE ON dist2k.FACT_INVOICE_PAYMENT (invoice_code);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_FACT_INVOICE_PAYMENT_DATASET' AND object_id = OBJECT_ID('dist2k.FACT_INVOICE_PAYMENT'))
  CREATE INDEX IX_FACT_INVOICE_PAYMENT_DATASET ON dist2k.FACT_INVOICE_PAYMENT (source_file_date, source_depot_code, position_code);

IF OBJECT_ID('dist2k.FACT_COLLECTION', 'U') IS NULL
BEGIN
  CREATE TABLE dist2k.FACT_COLLECTION (
    collection_code NVARCHAR(300) NOT NULL,
    invoice_code NVARCHAR(60) NULL,
    position_code NVARCHAR(20) NOT NULL,
    customer_code NVARCHAR(30) NOT NULL,
    issue_date DATETIME2(0) NULL,
    amount DECIMAL(18,4) NOT NULL,
    paymentform_code NVARCHAR(20) NULL,
    paymentform_desc NVARCHAR(50) NULL,
    source_file_name NVARCHAR(260) NULL,
    source_file_date DATE NULL,
    source_depot_code NVARCHAR(32) NULL,
    CONSTRAINT PK_FACT_COLLECTION PRIMARY KEY (collection_code),
    CONSTRAINT FK_COLL_POSITION FOREIGN KEY (position_code) REFERENCES dist2k.DIM_POSITION(position_code),
    CONSTRAINT FK_COLL_CUSTOMER FOREIGN KEY (customer_code) REFERENCES dist2k.DIM_CUSTOMER(customer_code)
  );
END

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_COLL_INVOICE' AND object_id = OBJECT_ID('dist2k.FACT_COLLECTION'))
  CREATE INDEX IX_COLL_INVOICE ON dist2k.FACT_COLLECTION (invoice_code);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_COLL_CUSTOMER' AND object_id = OBJECT_ID('dist2k.FACT_COLLECTION'))
  CREATE INDEX IX_COLL_CUSTOMER ON dist2k.FACT_COLLECTION (customer_code);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_COLL_DATE' AND object_id = OBJECT_ID('dist2k.FACT_COLLECTION'))
  CREATE INDEX IX_COLL_DATE ON dist2k.FACT_COLLECTION (issue_date);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_COLL_DATASET' AND object_id = OBJECT_ID('dist2k.FACT_COLLECTION'))
  CREATE INDEX IX_COLL_DATASET ON dist2k.FACT_COLLECTION (source_file_date, source_depot_code, position_code);

SELECT CASE WHEN OBJECT_ID('dist2k.FATURA_SATIRI', 'U') IS NULL THEN 1 ELSE 0 END AS satirKurulacak;
`)
  if (r.recordset?.[0]?.satirKurulacak !== 0) await faturaSatiriKur(pool)
}
