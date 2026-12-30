-- Dino Hesap veritabanının yapısı. DinoHesap-Yedekle.bat üretir, elle değiştirmeyin.
-- Boş bir veritabanında çalıştırın (harf düzeni: Turkish_CI_AS). Veri içermez.
SET ANSI_NULLS, QUOTED_IDENTIFIER ON
GO

IF SCHEMA_ID(N'dist2k') IS NULL EXEC(N'CREATE SCHEMA [dist2k]')
GO

CREATE TABLE [dbo].[AllocationEdits] (
  [Id] bigint IDENTITY(1,1) NOT NULL,
  [EntityType] nvarchar(16) NOT NULL,
  [EntityKey] nvarchar(300) NOT NULL,
  [FromJson] nvarchar(MAX) NULL,
  [ToJson] nvarchar(MAX) NOT NULL,
  [ChangedBy] nvarchar(64) NULL,
  [ChangedAt] datetime2(0) NOT NULL CONSTRAINT [DF_AllocationEdits_ChangedAt] DEFAULT (sysutcdatetime()),
  PRIMARY KEY CLUSTERED ([Id])
)
GO

CREATE TABLE [dbo].[AppSettings] (
  [SettingKey] nvarchar(64) NOT NULL,
  [SettingValue] nvarchar(256) NULL,
  [UpdatedBy] nvarchar(64) NULL,
  [UpdatedAt] datetime2(0) NOT NULL CONSTRAINT [DF_AppSettings_UpdatedAt] DEFAULT (sysutcdatetime()),
  PRIMARY KEY CLUSTERED ([SettingKey])
)
GO

CREATE TABLE [dbo].[DepotCashDeviceSettings] (
  [DepotCode] nvarchar(32) NOT NULL,
  [DeviceIp] nvarchar(128) NOT NULL,
  [DeviceUser] nvarchar(64) NOT NULL,
  [DevicePassword] nvarchar(128) NOT NULL,
  [UpdatedBy] nvarchar(64) NULL,
  [UpdatedAt] datetime2(0) NOT NULL CONSTRAINT [DF_DepotCashDeviceSettings_UpdatedAt] DEFAULT (sysutcdatetime()),
  PRIMARY KEY CLUSTERED ([DepotCode])
)
GO

CREATE TABLE [dbo].[ElogoBelge] (
  [Ettn] nvarchar(64) NOT NULL,
  [FaturaNo] nvarchar(64) NOT NULL,
  [Tur] varchar(10) NOT NULL,
  [Gun] date NOT NULL,
  [Kod] int NULL,
  [Aciklama] nvarchar(400) NULL,
  [Iptal] bit NOT NULL,
  [Zaman] datetime2(0) NOT NULL CONSTRAINT [DF_ElogoBelge_Zaman] DEFAULT (sysutcdatetime()),
  CONSTRAINT [PK_ElogoBelge] PRIMARY KEY CLUSTERED ([Ettn])
)
GO

CREATE NONCLUSTERED INDEX [IX_ElogoBelge_FaturaNo] ON [dbo].[ElogoBelge] ([FaturaNo]) INCLUDE ([Kod], [Aciklama], [Iptal], [Zaman])
GO

CREATE TABLE [dbo].[ElogoTarama] (
  [Gun] date NOT NULL,
  [Belge] int NOT NULL,
  [Zaman] datetime2(0) NOT NULL CONSTRAINT [DF_ElogoTarama_Zaman] DEFAULT (sysutcdatetime()),
  CONSTRAINT [PK_ElogoTarama] PRIMARY KEY CLUSTERED ([Gun])
)
GO

CREATE TABLE [dbo].[ImportFiles] (
  [Id] int IDENTITY(1,1) NOT NULL,
  [FileName] nvarchar(260) NOT NULL,
  [FileDate] date NULL,
  [DepotCode] nvarchar(32) NULL,
  [DepotCodeParsed] nvarchar(32) NULL,
  [DepotCodeSelected] nvarchar(32) NULL,
  [ImportedAt] datetime2(0) NOT NULL CONSTRAINT [DF_ImportFiles_ImportedAt] DEFAULT (sysutcdatetime()),
  [InvoiceCount] int NOT NULL,
  [PaymentCount] int NOT NULL,
  [JsonId] nvarchar(64) NULL,
  [JsonRowCount] int NULL,
  [JsonModDate] datetime2(0) NULL,
  PRIMARY KEY CLUSTERED ([Id]),
  UNIQUE NONCLUSTERED ([FileName])
)
GO

CREATE TABLE [dbo].[InvoiceAllocations] (
  [InvoiceCode] nvarchar(64) NOT NULL,
  [AllocationsJson] nvarchar(MAX) NOT NULL,
  [UpdatedBy] nvarchar(64) NULL,
  [UpdatedAt] datetime2(0) NOT NULL CONSTRAINT [DF_InvoiceAllocations_UpdatedAt] DEFAULT (sysutcdatetime()),
  PRIMARY KEY CLUSTERED ([InvoiceCode])
)
GO

CREATE TABLE [dbo].[IptalFaturaDurum] (
  [Id] int IDENTITY(1,1) NOT NULL,
  [FaturaNo] nvarchar(64) NOT NULL,
  [Durum] varchar(20) NULL,
  [Ekleyen] nvarchar(64) NOT NULL,
  [Zaman] datetime2(0) NOT NULL CONSTRAINT [DF_IptalFaturaDurum_Zaman] DEFAULT (sysutcdatetime()),
  CONSTRAINT [PK_IptalFaturaDurum] PRIMARY KEY CLUSTERED ([Id])
)
GO

CREATE NONCLUSTERED INDEX [IX_IptalFaturaDurum_FaturaNo] ON [dbo].[IptalFaturaDurum] ([FaturaNo], [Id])
GO

CREATE TABLE [dbo].[IptalFaturaElogo] (
  [FaturaNo] nvarchar(64) NOT NULL,
  [Iptal] bit NOT NULL,
  [Ettn] nvarchar(64) NULL,
  [Neden] tinyint NULL,
  [Aciklama] nvarchar(400) NULL,
  [IptalGunu] date NULL,
  [Sorgulayan] nvarchar(64) NOT NULL,
  [Zaman] datetime2(0) NOT NULL CONSTRAINT [DF_IptalFaturaElogo_Zaman] DEFAULT (sysutcdatetime()),
  [Bulundu] bit NULL,
  [Yanit] tinyint NULL,
  [BelgeKodu] int NULL,
  [BelgeAciklama] nvarchar(400) NULL,
  CONSTRAINT [PK_IptalFaturaElogo] PRIMARY KEY CLUSTERED ([FaturaNo])
)
GO

CREATE TABLE [dbo].[KullaniciPozisyon] (
  [UserName] nvarchar(64) NOT NULL,
  [PositionCode] nvarchar(64) NOT NULL,
  CONSTRAINT [PK_KullaniciPozisyon] PRIMARY KEY CLUSTERED ([UserName], [PositionCode])
)
GO

CREATE TABLE [dbo].[LoomisGonderim] (
  [Id] int IDENTITY(1,1) NOT NULL,
  [DepotCode] nvarchar(32) NOT NULL,
  [Tarih] date NOT NULL,
  [FisNo] nvarchar(50) NULL,
  [Aciklama] nvarchar(200) NULL,
  [Toplam] decimal(18,2) NOT NULL,
  [Gonderen] nvarchar(64) NOT NULL,
  [Zaman] datetime2(0) NOT NULL CONSTRAINT [DF_LoomisGonderim_Zaman] DEFAULT (sysutcdatetime()),
  [Iptal] bit NOT NULL CONSTRAINT [DF_LoomisGonderim_Iptal] DEFAULT ((0)),
  [IptalEden] nvarchar(64) NULL,
  [IptalZamani] datetime2(0) NULL,
  [IptalNedeni] nvarchar(400) NULL,
  CONSTRAINT [PK_LoomisGonderim] PRIMARY KEY CLUSTERED ([Id])
)
GO

CREATE TABLE [dbo].[LoomisGonderimSatir] (
  [GonderimId] int NOT NULL,
  [FileDate] date NOT NULL,
  [DepotCode] nvarchar(32) NOT NULL,
  [PositionCode] nvarchar(64) NOT NULL,
  [Tutar] decimal(18,2) NOT NULL,
  [Iptal] bit NOT NULL CONSTRAINT [DF_LoomisSatir_Iptal] DEFAULT ((0)),
  CONSTRAINT [PK_LoomisGonderimSatir] PRIMARY KEY CLUSTERED ([GonderimId], [FileDate], [PositionCode])
)
GO

CREATE UNIQUE NONCLUSTERED INDEX [UX_LoomisSatir_Gecerli] ON [dbo].[LoomisGonderimSatir] ([FileDate], [DepotCode], [PositionCode]) WHERE ([Iptal]=(0))
GO

CREATE TABLE [dbo].[Mutabakat] (
  [SourceFileDate] date NOT NULL,
  [DepotCode] nvarchar(32) NOT NULL,
  [PositionCode] nvarchar(64) NOT NULL,
  [Mode] nvarchar(8) NOT NULL,
  [TorbaTutari] decimal(18,4) NOT NULL,
  [EnteredAmount] decimal(18,4) NOT NULL,
  [AdjustmentAmount] decimal(18,4) NOT NULL,
  [DiffAmount] decimal(18,4) NOT NULL,
  [CashJson] nvarchar(MAX) NULL,
  [BankName] nvarchar(64) NULL,
  [BankDepositAmount] decimal(18,4) NULL,
  [DekontNo] nvarchar(64) NULL,
  [AdjustmentsJson] nvarchar(MAX) NULL,
  [Status] nvarchar(16) NOT NULL CONSTRAINT [DF_Mutabakat_Status] DEFAULT ('DRAFT'),
  [CreatedBy] nvarchar(64) NULL,
  [CreatedAt] datetime2(0) NOT NULL CONSTRAINT [DF_Mutabakat_CreatedAt] DEFAULT (sysutcdatetime()),
  [UpdatedBy] nvarchar(64) NULL,
  [UpdatedAt] datetime2(0) NOT NULL CONSTRAINT [DF_Mutabakat_UpdatedAt] DEFAULT (sysutcdatetime()),
  [CompletedBy] nvarchar(64) NULL,
  [CompletedAt] datetime2(0) NULL,
  [BankReceiptDateTime] datetime2(0) NULL,
  [BankExplanation] nvarchar(512) NULL,
  [YenidenKaydet] bit NOT NULL CONSTRAINT [DF_Mutabakat_YenidenKaydet] DEFAULT ((0)),
  [TemsilciGirdi] bit NOT NULL CONSTRAINT [DF_Mutabakat_TemsilciGirdi] DEFAULT ((0)),
  [OnayIstendi] datetime2(0) NULL,
  [OnayIsteyen] nvarchar(64) NULL,
  [GeriNedeni] nvarchar(400) NULL,
  [GeriGonderen] nvarchar(64) NULL,
  [DekontlarJson] nvarchar(MAX) NULL,
  CONSTRAINT [PK_Mutabakat] PRIMARY KEY CLUSTERED ([SourceFileDate], [DepotCode], [PositionCode])
)
GO

CREATE TABLE [dbo].[MutabakatArchive] (
  [ArchiveId] bigint IDENTITY(1,1) NOT NULL,
  [SourceFileDate] date NOT NULL,
  [DepotCode] nvarchar(32) NOT NULL,
  [PositionCode] nvarchar(64) NOT NULL,
  [Action] nvarchar(16) NOT NULL,
  [SnapshotJson] nvarchar(MAX) NOT NULL,
  [CreatedBy] nvarchar(64) NULL,
  [CreatedAt] datetime2(0) NOT NULL CONSTRAINT [DF_MutabakatArchive_CreatedAt] DEFAULT (sysutcdatetime()),
  PRIMARY KEY CLUSTERED ([ArchiveId])
)
GO

CREATE NONCLUSTERED INDEX [IX_MutabakatArchive_Key] ON [dbo].[MutabakatArchive] ([SourceFileDate], [DepotCode], [PositionCode], [CreatedAt] DESC)
GO

CREATE TABLE [dbo].[MutabakatCashReceiptUsage] (
  [SourceFileDate] date NOT NULL,
  [DepotCode] nvarchar(32) NOT NULL,
  [PositionCode] nvarchar(64) NOT NULL,
  [DeviceIp] nvarchar(128) NOT NULL,
  [ReceiptId] nvarchar(64) NOT NULL,
  [ReceiptDateTime] datetime2(0) NULL,
  [AutoNo] nvarchar(64) NULL,
  [SelectedBy] nvarchar(64) NULL,
  [SelectedAt] datetime2(0) NOT NULL CONSTRAINT [DF_MutabakatCashReceiptUsage_SelectedAt] DEFAULT (sysutcdatetime()),
  CONSTRAINT [PK_MutabakatCashReceiptUsage] PRIMARY KEY CLUSTERED ([SourceFileDate], [DepotCode], [PositionCode]),
  CONSTRAINT [UQ_MutabakatCashReceiptUsage_DeviceReceipt] UNIQUE NONCLUSTERED ([DeviceIp], [ReceiptId])
)
GO

CREATE TABLE [dbo].[MutabakatCashReceiptUsageItems] (
  [SourceFileDate] date NOT NULL,
  [DepotCode] nvarchar(32) NOT NULL,
  [PositionCode] nvarchar(64) NOT NULL,
  [DeviceIp] nvarchar(128) NOT NULL,
  [ReceiptId] nvarchar(64) NOT NULL,
  [ReceiptDateTime] datetime2(0) NULL,
  [AutoNo] nvarchar(64) NULL,
  [SelectedBy] nvarchar(64) NULL,
  [SelectedAt] datetime2(0) NOT NULL CONSTRAINT [DF_MutabakatCashReceiptUsageItems_SelectedAt] DEFAULT (sysutcdatetime()),
  CONSTRAINT [PK_MutabakatCashReceiptUsageItems] PRIMARY KEY CLUSTERED ([SourceFileDate], [DepotCode], [PositionCode], [DeviceIp], [ReceiptId]),
  CONSTRAINT [UQ_MutabakatCashReceiptUsageItems_DeviceReceipt] UNIQUE NONCLUSTERED ([DeviceIp], [ReceiptId])
)
GO

CREATE TABLE [dbo].[NakitBaslangic] (
  [DepotCode] nvarchar(32) NOT NULL,
  [Tarih] date NOT NULL,
  [Tutar] decimal(18,2) NOT NULL,
  [Giren] nvarchar(64) NOT NULL,
  [Zaman] datetime2(0) NOT NULL CONSTRAINT [DF_NakitBaslangic_Zaman] DEFAULT (sysutcdatetime()),
  CONSTRAINT [PK_NakitBaslangic] PRIMARY KEY CLUSTERED ([DepotCode])
)
GO

CREATE TABLE [dbo].[NetsisAktarim] (
  [Id] int IDENTITY(1,1) NOT NULL,
  [Tur] varchar(10) NOT NULL,
  [Sirket] nvarchar(64) NOT NULL,
  [FileDate] date NOT NULL,
  [DepotCode] nvarchar(32) NOT NULL,
  [PositionCode] nvarchar(64) NOT NULL,
  [Durum] varchar(12) NOT NULL,
  [Uyarililar] bit NOT NULL CONSTRAINT [DF_NetsisAktarim_Uyarililar] DEFAULT ((0)),
  [Toplam] int NULL,
  [Mesaj] nvarchar(1000) NULL,
  [Gerekce] nvarchar(400) NULL,
  [SubeJson] nvarchar(MAX) NOT NULL,
  [Kullanici] nvarchar(64) NOT NULL,
  [Baslangic] datetime2(0) NOT NULL CONSTRAINT [DF_NetsisAktarim_Baslangic] DEFAULT (sysutcdatetime()),
  [Bitis] datetime2(0) NULL,
  CONSTRAINT [PK_NetsisAktarim] PRIMARY KEY CLUSTERED ([Id])
)
GO

CREATE NONCLUSTERED INDEX [IX_NetsisAktarim_Pozisyon] ON [dbo].[NetsisAktarim] ([FileDate], [DepotCode], [PositionCode], [Id] DESC)
GO

CREATE TABLE [dbo].[NetsisAktarimBelge] (
  [Sirket] nvarchar(64) NOT NULL,
  [FileDate] date NOT NULL,
  [DepotCode] nvarchar(32) NOT NULL,
  [PositionCode] nvarchar(64) NOT NULL,
  [Tur] varchar(12) NOT NULL,
  [BelgeNo] nvarchar(30) NOT NULL,
  [CariKod] nvarchar(30) NOT NULL,
  [CariAd] nvarchar(200) NULL,
  [Tutar] decimal(18,2) NOT NULL,
  [Kasa] decimal(18,2) NOT NULL,
  [Durum] varchar(12) NOT NULL,
  [Mesaj] nvarchar(1000) NULL,
  [AktarimId] int NOT NULL,
  [Zaman] datetime2(0) NOT NULL CONSTRAINT [DF_NetsisAktarimBelge_Zaman] DEFAULT (sysutcdatetime()),
  CONSTRAINT [PK_NetsisAktarimBelge] PRIMARY KEY CLUSTERED ([FileDate], [DepotCode], [PositionCode], [Sirket], [Tur], [BelgeNo], [CariKod])
)
GO

CREATE TABLE [dbo].[NetsisAyar] (
  [Id] int NOT NULL,
  [AyarJson] nvarchar(MAX) NOT NULL,
  [UpdatedBy] nvarchar(64) NOT NULL,
  [UpdatedAt] datetime2(0) NOT NULL CONSTRAINT [DF_NetsisAyar_Zaman] DEFAULT (sysutcdatetime()),
  CONSTRAINT [PK_NetsisAyar] PRIMARY KEY CLUSTERED ([Id]),
  CONSTRAINT [CK_NetsisAyar] CHECK ([Id]=(1))
)
GO

CREATE TABLE [dbo].[NetsisKontrol] (
  [FileDate] date NOT NULL,
  [DepotCode] nvarchar(32) NOT NULL,
  [PositionCode] nvarchar(64) NOT NULL,
  [Sirket] nvarchar(64) NOT NULL,
  [Imza] char(64) NOT NULL,
  [SonucJson] nvarchar(MAX) NOT NULL,
  [Kullanici] nvarchar(64) NOT NULL,
  [Zaman] datetime2(0) NOT NULL CONSTRAINT [DF_NetsisKontrol_Zaman] DEFAULT (sysutcdatetime()),
  CONSTRAINT [PK_NetsisKontrol] PRIMARY KEY CLUSTERED ([FileDate], [DepotCode], [PositionCode])
)
GO

CREATE TABLE [dbo].[PaymentAllocations] (
  [PaymentKey] nvarchar(300) NOT NULL,
  [AllocationsJson] nvarchar(MAX) NOT NULL,
  [UpdatedBy] nvarchar(64) NULL,
  [UpdatedAt] datetime2(0) NOT NULL CONSTRAINT [DF_PaymentAllocations_UpdatedAt] DEFAULT (sysutcdatetime()),
  PRIMARY KEY CLUSTERED ([PaymentKey])
)
GO

CREATE TABLE [dbo].[PositionRepresentativeMap] (
  [PositionCode] nvarchar(64) NOT NULL,
  [RepresentativeName] nvarchar(128) NOT NULL,
  [PhoneNumber] nvarchar(32) NULL,
  [UpdatedBy] nvarchar(64) NULL,
  [UpdatedAt] datetime2(0) NOT NULL CONSTRAINT [DF_PositionRepresentativeMap_UpdatedAt] DEFAULT (sysutcdatetime()),
  [CariKod] nvarchar(15) NULL,
  [CariAd] nvarchar(100) NULL,
  PRIMARY KEY CLUSTERED ([PositionCode])
)
GO

CREATE TABLE [dbo].[SatisDosyasi] (
  [Id] int IDENTITY(1,1) NOT NULL,
  [FileName] nvarchar(260) NOT NULL,
  [FileDate] date NOT NULL,
  [DepotCode] nvarchar(32) NOT NULL,
  [Sha256] char(64) NOT NULL,
  [Icerik] varbinary(MAX) NOT NULL,
  [Yukleyen] nvarchar(64) NOT NULL,
  [YuklemeZamani] datetime2(0) NOT NULL CONSTRAINT [DF_SatisDosyasi_Zaman] DEFAULT (sysutcdatetime()),
  CONSTRAINT [PK_SatisDosyasi] PRIMARY KEY CLUSTERED ([Id]),
  CONSTRAINT [UQ_SatisDosyasi] UNIQUE NONCLUSTERED ([FileDate], [DepotCode], [Sha256])
)
GO

CREATE TABLE [dbo].[SatisPozisyon] (
  [FileDate] date NOT NULL,
  [DepotCode] nvarchar(32) NOT NULL,
  [PositionCode] nvarchar(64) NOT NULL,
  [Ozet] char(64) NOT NULL,
  [DosyaId] int NOT NULL,
  [Zaman] datetime2(0) NOT NULL CONSTRAINT [DF_SatisPozisyon_Zaman] DEFAULT (sysutcdatetime()),
  CONSTRAINT [PK_SatisPozisyon] PRIMARY KEY CLUSTERED ([FileDate], [DepotCode], [PositionCode])
)
GO

CREATE TABLE [dbo].[UiEventLog] (
  [Id] int IDENTITY(1,1) NOT NULL,
  [CreatedAt] datetime2(0) NOT NULL CONSTRAINT [DF_UiEventLog_CreatedAt] DEFAULT (sysutcdatetime()),
  [UserName] nvarchar(64) NULL,
  [EventType] nvarchar(16) NOT NULL,
  [Message] nvarchar(1024) NOT NULL,
  [ContextJson] nvarchar(MAX) NULL,
  PRIMARY KEY CLUSTERED ([Id])
)
GO

CREATE TABLE [dbo].[Users] (
  [Id] int IDENTITY(1,1) NOT NULL,
  [UserName] nvarchar(64) NOT NULL,
  [PasswordSalt] varbinary(16) NOT NULL,
  [PasswordHash] varbinary(32) NOT NULL,
  [IsAdmin] bit NOT NULL CONSTRAINT [DF_Users_IsAdmin] DEFAULT ((0)),
  [IsActive] bit NOT NULL CONSTRAINT [DF_Users_IsActive] DEFAULT ((1)),
  [CreatedAt] datetime2(0) NOT NULL CONSTRAINT [DF_Users_CreatedAt] DEFAULT (sysutcdatetime()),
  [RoleCode] nvarchar(32) NULL,
  [SifreZamani] bigint NULL,
  PRIMARY KEY CLUSTERED ([Id]),
  UNIQUE NONCLUSTERED ([UserName])
)
GO

CREATE TABLE [dbo].[UserScreenPermissions] (
  [UserName] nvarchar(64) NOT NULL,
  [CanMain] bit NOT NULL CONSTRAINT [DF_UserScreenPermissions_CanMain] DEFAULT ((1)),
  [CanMutabakat] bit NOT NULL CONSTRAINT [DF_UserScreenPermissions_CanMutabakat] DEFAULT ((1)),
  [CanBayiHavaleMatch] bit NOT NULL CONSTRAINT [DF_UserScreenPermissions_CanBayiHavaleMatch] DEFAULT ((1)),
  [CanPositionRepresentative] bit NOT NULL CONSTRAINT [DF_UserScreenPermissions_CanPositionRepresentative] DEFAULT ((1)),
  [CanUserAdmin] bit NOT NULL CONSTRAINT [DF_UserScreenPermissions_CanUserAdmin] DEFAULT ((0)),
  [UpdatedBy] nvarchar(64) NULL,
  [UpdatedAt] datetime2(0) NOT NULL CONSTRAINT [DF_UserScreenPermissions_UpdatedAt] DEFAULT (sysutcdatetime()),
  [CanNetsisAktarim] bit NULL,
  PRIMARY KEY CLUSTERED ([UserName])
)
GO

CREATE TABLE [dist2k].[DIM_CUSTOMER] (
  [customer_code] nvarchar(30) NOT NULL,
  [registered_name] nvarchar(200) NOT NULL,
  [tax_number] nvarchar(20) NULL,
  [license_number] nvarchar(30) NULL,
  CONSTRAINT [PK_DIM_CUSTOMER] PRIMARY KEY CLUSTERED ([customer_code])
)
GO

CREATE TABLE [dist2k].[DIM_POSITION] (
  [position_code] nvarchar(20) NOT NULL,
  [description] nvarchar(100) NOT NULL,
  CONSTRAINT [PK_DIM_POSITION] PRIMARY KEY CLUSTERED ([position_code])
)
GO

CREATE TABLE [dist2k].[DIM_PRODUCT] (
  [product_code] nvarchar(20) NOT NULL,
  [sequence_no] int NOT NULL,
  [description] nvarchar(100) NOT NULL,
  [product_id] int IDENTITY(1,1) NOT NULL,
  CONSTRAINT [PK_DIM_PRODUCT] PRIMARY KEY CLUSTERED ([product_code]),
  CONSTRAINT [UQ_DIM_PRODUCT_ID] UNIQUE NONCLUSTERED ([product_id])
)
GO

CREATE TABLE [dist2k].[FACT_COLLECTION] (
  [collection_code] nvarchar(300) NOT NULL,
  [invoice_code] nvarchar(60) NULL,
  [position_code] nvarchar(20) NOT NULL,
  [customer_code] nvarchar(30) NOT NULL,
  [issue_date] datetime2(0) NULL,
  [amount] decimal(18,4) NOT NULL,
  [paymentform_code] nvarchar(20) NULL,
  [paymentform_desc] nvarchar(50) NULL,
  [source_file_name] nvarchar(260) NULL,
  [source_file_date] date NULL,
  [source_depot_code] nvarchar(32) NULL,
  CONSTRAINT [PK_FACT_COLLECTION] PRIMARY KEY CLUSTERED ([collection_code])
)
GO

CREATE NONCLUSTERED INDEX [IX_COLL_CUSTOMER] ON [dist2k].[FACT_COLLECTION] ([customer_code])
GO

CREATE NONCLUSTERED INDEX [IX_COLL_DATASET] ON [dist2k].[FACT_COLLECTION] ([source_file_date], [source_depot_code], [position_code])
GO

CREATE NONCLUSTERED INDEX [IX_COLL_DATE] ON [dist2k].[FACT_COLLECTION] ([issue_date])
GO

CREATE NONCLUSTERED INDEX [IX_COLL_INVOICE] ON [dist2k].[FACT_COLLECTION] ([invoice_code])
GO

CREATE TABLE [dist2k].[FACT_INVOICE] (
  [invoice_code] nvarchar(60) NOT NULL,
  [is_edos] bit NOT NULL CONSTRAINT [DF_FACT_INVOICE_is_edos] DEFAULT ((0)),
  [legal_number] nvarchar(64) NOT NULL,
  [status] char(1) NOT NULL,
  [sales_type] nvarchar(20) NOT NULL,
  [issue_date] datetime2(0) NOT NULL,
  [due_date] datetime2(0) NULL,
  [credit_days] int NOT NULL CONSTRAINT [DF_FACT_INVOICE_credit_days] DEFAULT ((0)),
  [net_amount] decimal(18,4) NOT NULL CONSTRAINT [DF_FACT_INVOICE_net_amount] DEFAULT ((0)),
  [outstanding_amount] decimal(18,4) NOT NULL CONSTRAINT [DF_FACT_INVOICE_outstanding_amount] DEFAULT ((0)),
  [tax_amount] decimal(18,4) NOT NULL CONSTRAINT [DF_FACT_INVOICE_tax_amount] DEFAULT ((0)),
  [total_discount] decimal(18,4) NOT NULL CONSTRAINT [DF_FACT_INVOICE_total_discount] DEFAULT ((0)),
  [customer_code] nvarchar(30) NOT NULL,
  [position_code] nvarchar(20) NOT NULL,
  [source_file_name] nvarchar(260) NULL,
  [source_file_date] date NULL,
  [source_depot_code] nvarchar(32) NULL,
  [invoice_id] int IDENTITY(1,1) NOT NULL,
  CONSTRAINT [PK_FACT_INVOICE] PRIMARY KEY CLUSTERED ([invoice_code]),
  CONSTRAINT [UQ_FACT_INVOICE_ID] UNIQUE NONCLUSTERED ([invoice_id])
)
GO

CREATE NONCLUSTERED INDEX [IX_INV_CUSTOMER] ON [dist2k].[FACT_INVOICE] ([customer_code])
GO

CREATE NONCLUSTERED INDEX [IX_INV_ISSUEDATE] ON [dist2k].[FACT_INVOICE] ([issue_date])
GO

CREATE NONCLUSTERED INDEX [IX_INV_POSITION] ON [dist2k].[FACT_INVOICE] ([position_code])
GO

CREATE NONCLUSTERED INDEX [IX_INV_SOURCE_DATASET] ON [dist2k].[FACT_INVOICE] ([source_file_date], [source_depot_code], [position_code])
GO

CREATE NONCLUSTERED INDEX [IX_INV_STATUS] ON [dist2k].[FACT_INVOICE] ([status])
GO

CREATE TABLE [dist2k].[FACT_INVOICE_PAYMENT] (
  [payment_code] nvarchar(300) NOT NULL,
  [invoice_code] nvarchar(60) NOT NULL,
  [issue_date] datetime2(0) NULL,
  [amount] decimal(18,4) NOT NULL,
  [paymentform_code] nvarchar(20) NULL,
  [paymentform_desc] nvarchar(50) NULL,
  [source_file_name] nvarchar(260) NULL,
  [source_file_date] date NULL,
  [source_depot_code] nvarchar(32) NULL,
  [position_code] nvarchar(20) NULL,
  [customer_code] nvarchar(30) NULL,
  CONSTRAINT [PK_FACT_INVOICE_PAYMENT] PRIMARY KEY CLUSTERED ([payment_code])
)
GO

CREATE NONCLUSTERED INDEX [IX_FACT_INVOICE_PAYMENT_DATASET] ON [dist2k].[FACT_INVOICE_PAYMENT] ([source_file_date], [source_depot_code], [position_code])
GO

CREATE NONCLUSTERED INDEX [IX_FACT_INVOICE_PAYMENT_INVOICE] ON [dist2k].[FACT_INVOICE_PAYMENT] ([invoice_code])
GO

CREATE TABLE [dist2k].[FATURA_SATIRI] (
  [invoice_id] int NOT NULL,
  [line_no] smallint NOT NULL,
  [product_id] int NOT NULL,
  [quantity] float NOT NULL,
  [net_amount] decimal(18,4) NOT NULL,
  [gross_amount] decimal(18,4) NOT NULL,
  [price] decimal(18,4) NOT NULL,
  [availability] bit NOT NULL,
  CONSTRAINT [PK_FATURA_SATIRI] PRIMARY KEY CLUSTERED ([invoice_id], [line_no])
)
GO

ALTER TABLE [dbo].[LoomisGonderimSatir] ADD CONSTRAINT [FK_LoomisSatir_Gonderim] FOREIGN KEY ([GonderimId]) REFERENCES [dbo].[LoomisGonderim] ([Id])
GO

ALTER TABLE [dbo].[SatisPozisyon] ADD CONSTRAINT [FK_SatisPozisyon_Dosya] FOREIGN KEY ([DosyaId]) REFERENCES [dbo].[SatisDosyasi] ([Id])
GO

ALTER TABLE [dist2k].[FACT_COLLECTION] ADD CONSTRAINT [FK_COLL_CUSTOMER] FOREIGN KEY ([customer_code]) REFERENCES [dist2k].[DIM_CUSTOMER] ([customer_code])
GO

ALTER TABLE [dist2k].[FACT_COLLECTION] ADD CONSTRAINT [FK_COLL_POSITION] FOREIGN KEY ([position_code]) REFERENCES [dist2k].[DIM_POSITION] ([position_code])
GO

ALTER TABLE [dist2k].[FACT_INVOICE] ADD CONSTRAINT [FK_INV_CUSTOMER] FOREIGN KEY ([customer_code]) REFERENCES [dist2k].[DIM_CUSTOMER] ([customer_code])
GO

ALTER TABLE [dist2k].[FACT_INVOICE] ADD CONSTRAINT [FK_INV_POSITION] FOREIGN KEY ([position_code]) REFERENCES [dist2k].[DIM_POSITION] ([position_code])
GO

ALTER TABLE [dist2k].[FACT_INVOICE_PAYMENT] ADD CONSTRAINT [FK_PAY_INVOICE] FOREIGN KEY ([invoice_code]) REFERENCES [dist2k].[FACT_INVOICE] ([invoice_code])
GO

ALTER TABLE [dist2k].[FATURA_SATIRI] ADD CONSTRAINT [FK_FATURA_SATIRI_FATURA] FOREIGN KEY ([invoice_id]) REFERENCES [dist2k].[FACT_INVOICE] ([invoice_id])
GO

ALTER TABLE [dist2k].[FATURA_SATIRI] ADD CONSTRAINT [FK_FATURA_SATIRI_URUN] FOREIGN KEY ([product_id]) REFERENCES [dist2k].[DIM_PRODUCT] ([product_id])
GO

CREATE VIEW dist2k.FACT_INVOICE_LINE AS
SELECT f.invoice_code, CAST(s.line_no AS INT) AS line_no, u.product_code, s.quantity, s.net_amount, s.gross_amount, s.price, s.availability
FROM dist2k.FATURA_SATIRI s JOIN dist2k.FACT_INVOICE f ON f.invoice_id = s.invoice_id JOIN dist2k.DIM_PRODUCT u ON u.product_id = s.product_id
GO

CREATE TRIGGER dist2k.FACT_INVOICE_LINE_EKLE ON dist2k.FACT_INVOICE_LINE INSTEAD OF INSERT AS
BEGIN
  SET NOCOUNT ON;
  DECLARE @n INT = (SELECT COUNT(*) FROM inserted);
  INSERT dist2k.FATURA_SATIRI (invoice_id, line_no, product_id, quantity, net_amount, gross_amount, price, availability)
  SELECT f.invoice_id, i.line_no, u.product_id, i.quantity, i.net_amount, i.gross_amount, i.price, i.availability
  FROM inserted i JOIN dist2k.FACT_INVOICE f ON f.invoice_code = i.invoice_code JOIN dist2k.DIM_PRODUCT u ON u.product_code = i.product_code;
  IF @@ROWCOUNT <> @n THROW 50420, N'Faturası ya da ürünü kayıtlı olmayan satır yazılamaz.', 1;
END
GO

CREATE TRIGGER dist2k.FACT_INVOICE_LINE_SIL ON dist2k.FACT_INVOICE_LINE INSTEAD OF DELETE AS
BEGIN
  SET NOCOUNT ON;
  DELETE s FROM dist2k.FATURA_SATIRI s JOIN dist2k.FACT_INVOICE f ON f.invoice_id = s.invoice_id JOIN deleted d ON d.invoice_code = f.invoice_code AND d.line_no = s.line_no;
END
GO
