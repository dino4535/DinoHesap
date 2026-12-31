// Veritabanı belgesindeki (veritabani/yapi.md) açıklamalar. Tablo ya da alan eklenince buraya da yazın; test eksik olanı söyler.

/** Birçok tabloda aynı anlama gelen alanlar */
const ORTAK = {
  UserName: 'Kullanıcı adı',
  UpdatedBy: 'Son değiştiren kullanıcı',
  UpdatedAt: 'Son değişiklik zamanı (UTC)',
  CreatedBy: 'Oluşturan kullanıcı',
  CreatedAt: 'Oluşturma zamanı (UTC)',
  FileDate: 'Satış dosyasının günü',
  SourceFileDate: 'Satış dosyasının günü',
  DepotCode: 'Depo kodu (DIST2F, DIST2K, DIST28)',
  PositionCode: 'Pozisyon kodu',
  Zaman: 'Kayıt zamanı (UTC)',
  Kullanici: 'İşlemi yapan kullanıcı',
  Sirket: 'Netsis veritabanının adı (ör. TEST2026)',
  source_file_name: 'Kaydın geldiği dosyanın adı',
  source_file_date: 'Kaydın geldiği dosyanın günü',
  source_depot_code: 'Kaydın geldiği depo',
  invoice_code: 'Fatura kodu',
  invoice_id: 'Faturanın kısa numarası; satırlar bununla bağlanır',
  product_id: 'Ürünün kısa numarası; satırlar bununla bağlanır',
  customer_code: 'Müşteri kodu',
  position_code: 'Pozisyon kodu',
  product_code: 'Ürün kodu',
  paymentform_code: 'Ödeme biçimi kodu (CASH, HAVALE, VADETAH…)',
  paymentform_desc: 'Ödeme biçiminin adı',
}
const FIS = {
  DeviceIp: 'Para sayma cihazının adresi',
  ReceiptId: 'Cihazdaki sayım fişinin numarası; bir fiş yalnızca bir kez kullanılabilir',
  ReceiptDateTime: 'Sayımın zamanı',
  AutoNo: 'Cihazın verdiği sıra numarası',
  SelectedBy: 'Fişi seçen kullanıcı',
  SelectedAt: 'Seçilme zamanı (UTC)',
}

export const BOLUMLER = [
  ['Kullanıcılar', {
    'dbo.Users': ['Uygulamaya giren kullanıcılar.', {
      Id: 'Sıra numarası', PasswordSalt: 'Şifre özetinin rastgele tuzu', PasswordHash: 'Şifrenin geri çevrilemeyen özeti (PBKDF2); şifrenin kendisi tutulmaz',
      IsAdmin: 'Yönetici mi', IsActive: 'Girişi açık mı', SifreZamani: 'Şifrenin verildiği an (epoch, ms); daha önce açılmış oturumlar geçersizdir', RoleCode: 'Rol: ADMIN, PLAN_MUHASEBE, SHEF, TEMSILCI',
    }],
    'dbo.UserScreenPermissions': ['Kullanıcının hangi ekranları görebildiği.', {
      CanMain: 'Ana ekran', CanMutabakat: 'Mutabakat', CanGunSonu: 'Gün Sonu Raporu', CanFaturaKontrol: 'Fatura Kontrol', CanFaturaEslestirme: 'Fatura Eşleştirme', CanIptal: 'İptal E-Faturalar', CanNakit: 'Nakit Takibi', CanBayiHavaleMatch: 'Bayi havale eşleştirme', CanPositionRepresentative: 'Pozisyon–temsilci tanımları', CanUserAdmin: 'Kullanıcı yönetimi', CanNetsisAktarim: 'Netsis aktarımı; boşsa role göre belirlenir',
    }],
    'dbo.KullaniciPozisyon': ['Temsilci rolündeki kullanıcının kapatabildiği pozisyonlar.', {}],
  }],
  ['Yüklenen satış dosyaları', {
    'dbo.ImportFiles': ['Yüklenen dosyaların listesi.', {
      Id: 'Sıra numarası', FileName: 'Dosya adı', DepotCodeParsed: 'Dosya adından okunan depo', DepotCodeSelected: 'Yüklerken seçilen depo', ImportedAt: 'Yükleme zamanı (UTC)',
      InvoiceCount: 'Fatura sayısı', PaymentCount: 'Ödeme sayısı', JsonId: 'Dosyanın içindeki Id', JsonRowCount: 'Dosyanın içindeki satır sayısı', JsonModDate: 'Dosyanın içindeki değişiklik tarihi',
    }],
    'dbo.SatisDosyasi': ['Yüklenen dosyaların aslı.', { Id: 'Dosya numarası', FileName: 'Dosya adı', Sha256: 'İçeriğin özeti; aynı dosya ikinci kez saklanmaz', Icerik: 'Dosyanın kendisi (gzip ile sıkıştırılmış)', Yukleyen: 'Yükleyen kullanıcı', YuklemeZamani: 'Yükleme zamanı (UTC)' }],
    'dbo.SatisPozisyon': ['Her pozisyonun şu anki verisinin hangi dosyadan geldiği.', { Ozet: 'Pozisyon verisinin özeti; yeni dosyada değişip değişmediği buradan anlaşılır', DosyaId: 'Verinin geldiği dosya' }],
  }],
  ['Fatura ve tahsilat (satış dosyasından)', {
    'dist2k.FACT_INVOICE': ['Faturalar.', {
      is_edos: 'Dosyadaki ISEDOS bilgisi', legal_number: 'Resmî fatura numarası', status: 'Durum; X = iptal', sales_type: 'Satış türü', issue_date: 'Fatura tarihi', due_date: 'Vade tarihi', credit_days: 'Vade günü',
      net_amount: 'Net tutar', outstanding_amount: 'Kalan borç', tax_amount: 'Vergi tutarı', total_discount: 'Toplam iskonto',
    }],
    'dist2k.FATURA_SATIRI': ['Fatura satırları. Fatura ve ürün kodlarıyla okumak için dist2k.FACT_INVOICE_LINE görünümünü kullanın.', { line_no: 'Faturadaki sırası', quantity: 'Miktar (paket); raporda 10’a bölünüp karton gösterilir', net_amount: 'Net tutar', gross_amount: 'Brüt tutar', price: 'Birim fiyat', availability: 'Dosyadaki AVAILABILITY bilgisi' }],
    'dist2k.FACT_INVOICE_PAYMENT': ['Faturayla birlikte alınan ödemeler.', { payment_code: 'Ödeme kodu', issue_date: 'Ödeme tarihi', amount: 'Tutar' }],
    'dist2k.FACT_COLLECTION': ['Eski faturalar için yapılan tahsilatlar.', { collection_code: 'Tahsilat kodu', invoice_code: 'Tahsil edilen fatura; bu veritabanında olmayabilir', issue_date: 'Tahsilat tarihi', amount: 'Tutar' }],
  }],
  ['Müşteri, ürün, pozisyon', {
    'dist2k.DIM_CUSTOMER': ['Müşteriler.', { registered_name: 'Resmî unvan', tax_number: 'Vergi numarası', license_number: 'Ruhsat numarası' }],
    'dist2k.DIM_PRODUCT': ['Ürünler.', { sequence_no: 'Listeleme sırası', description: 'Ürün adı' }],
    'dist2k.DIM_POSITION': ['Pozisyonlar.', { description: 'Pozisyonun adı' }],
    'dbo.PositionRepresentativeMap': ['Pozisyonun temsilcisi ve Netsis’teki personel carisi.', { RepresentativeName: 'Temsilcinin adı', PhoneNumber: 'Telefonu', CariKod: 'Açık/fazlanın yazılacağı personel cari kodu', CariAd: 'Personel carisinin adı' }],
  }],
  ['Hesap kapatma (mutabakat)', {
    'dbo.Mutabakat': ['Bir pozisyonun bir günlük hesabı.', {
      Mode: 'Teslim biçimi: NAKIT, BANKA, KARMA', TorbaTutari: 'Temsilciden beklenen tutar', EnteredAmount: 'Teslim edilen toplam (nakit + banka)', AdjustmentAmount: 'Düzeltmelerin toplamı', DiffAmount: 'Kalan fark',
      CashJson: 'Banknot dökümü', BankName: 'Banka (ilk dekont)', BankDepositAmount: 'Bankaya yatan toplam', DekontNo: 'Dekont numarası (ilk dekont)', BankReceiptDateTime: 'Dekont zamanı (ilk dekont)', BankExplanation: 'Banka açıklaması (ilk dekont)', DekontlarJson: 'Bütün dekontlar',
      AdjustmentsJson: 'Düzeltmeler: ACIK, FAZLA, GELMEYEN_HAVALE_NAKIT, HATALI_TAHSILAT, DIGER', Status: 'DRAFT = taslak, COMPLETED = kapalı', CompletedBy: 'Kapatan kullanıcı', CompletedAt: 'Kapanma zamanı (UTC)',
      YenidenKaydet: '1 ise veri sonradan değişti, hesap yeniden kaydedilmeli', TemsilciGirdi: 'Hesabı temsilci mi girdi', OnayIstendi: 'Temsilcinin onaya gönderdiği an', OnayIsteyen: 'Onaya gönderen', GeriNedeni: 'Muhasebenin geri gönderme nedeni', GeriGonderen: 'Geri gönderen',
    }],
    'dbo.MutabakatArchive': ['Hesabın kaydedilme, kapanma ve yeniden açılma geçmişi.', { ArchiveId: 'Sıra numarası', Action: 'SAVE, COMPLETE, REOPEN', SnapshotJson: 'Hesabın o andaki hali' }],
    'dbo.MutabakatCashReceiptUsage': ['Hesapta kullanılan sayım fişi (hesap başına tek fiş, eski biçim).', FIS],
    'dbo.MutabakatCashReceiptUsageItems': ['Hesapta kullanılan sayım fişleri (birden çok olabilir).', FIS],
    'dbo.InvoiceAllocations': ['Faturanın elle değiştirilen ödeme dağılımı.', { InvoiceCode: 'Fatura kodu', AllocationsJson: 'Ödeme tipi ve tutarları' }],
    'dbo.PaymentAllocations': ['Tahsilatın elle değiştirilen ödeme dağılımı.', { PaymentKey: 'Tahsilatın anahtarı', AllocationsJson: 'Ödeme tipi ve tutarları' }],
    'dbo.AllocationEdits': ['Ödeme tipi değişikliklerinin geçmişi.', { Id: 'Sıra numarası', EntityType: 'invoice = fatura, payment = tahsilat', EntityKey: 'Değişen kaydın anahtarı', FromJson: 'Önceki dağılım', ToJson: 'Yeni dağılım', ChangedBy: 'Değiştiren', ChangedAt: 'Değişiklik zamanı (UTC)' }],
  }],
  ['Netsis aktarımı', {
    'dbo.NetsisAyar': ['Netsis ayarları; tek satırdır.', { Id: 'Her zaman 1', AyarJson: 'Şirket, depoların şube/kasa/hesap kodları, ödeme kodları' }],
    'dbo.NetsisKontrol': ['Pozisyonun son Netsis kontrolü.', { Imza: 'Kontrol anındaki verinin özeti; değişirse sonuç eskimiştir', SonucJson: 'Kontrol sonucu' }],
    'dbo.NetsisAktarim': ['Aktarım ve geri alma işleri.', {
      Id: 'İş numarası', Tur: 'AKTAR, GERIAL', Durum: 'SIRADA, SURUYOR, TAMAM, EKSIK, HATA, YARIDA, GERIALINDI', Uyarililar: 'Uyarılı belgeler de yazılsın mı', Toplam: 'Belge sayısı', Mesaj: 'Sonuç ya da hata açıklaması', Gerekce: 'Kullanıcının yazdığı gerekçe',
      SubeJson: 'İş başlarken geçerli olan şube ayarı', Baslangic: 'Başlama zamanı (UTC)', Bitis: 'Bitiş zamanı (UTC)',
    }],
    'dbo.NetsisAktarimBelge': ['Netsis’e yazılan her belgenin son durumu.', {
      Tur: 'fatura, nakit, tahsilat, duzeltme', BelgeNo: 'Netsis’teki belge numarası', CariKod: 'Netsis cari kodu', CariAd: 'Cari adı', Tutar: 'Belge tutarı', Kasa: 'Kasaya giren tutar',
      Durum: 'YAZILIYOR, YAZILDI, KAYITLI, ATLANDI, HATA, BASARISIZ, GERIALINDI', Mesaj: 'Açıklama', AktarimId: 'NetsisAktarim iş numarası (veritabanı bağı yok)',
    }],
  }],
  ['Nakit ve Loomis', {
    'dbo.NakitBaslangic': ['Depodaki nakdin sayılmaya başladığı gün ve tutar.', { Tarih: 'Başlangıç günü', Tutar: 'O günün başındaki nakit', Giren: 'Giren kullanıcı' }],
    'dbo.LoomisGonderim': ['Loomis’e teslim edilen nakit. Geri alınan gönderim silinmez.', { Id: 'Gönderim numarası', Tarih: 'Teslim günü', FisNo: 'Loomis fiş numarası', Aciklama: 'Açıklama', Toplam: 'Toplam tutar', Gonderen: 'Kaydeden kullanıcı', Iptal: '1 ise geri alındı', IptalEden: 'Geri alan', IptalZamani: 'Geri alma zamanı (UTC)', IptalNedeni: 'Geri alma nedeni' }],
    'dbo.LoomisGonderimSatir': ['Gönderimin içindeki pozisyon günleri.', { GonderimId: 'Bağlı olduğu gönderim', Tutar: 'Pozisyonun o günkü nakdi', Iptal: '1 ise gönderim geri alındı' }],
  }],
  ['İptal e-Faturalar', {
    'dbo.IptalFaturaDurum': ['İptal e-Faturaya elle eklenen durum. Geçmiş silinmez, geçerli olan en son satırdır.', { Id: 'Sıra numarası', FaturaNo: 'Resmî fatura numarası', Durum: 'IADE_KESILDI: faturaya iade kesildi, GIB_IPTAL: GİB üzerinden iptal edildi, boş: durum kaldırıldı', Ekleyen: 'Ekleyen kullanıcı', Zaman: 'Ekleme zamanı (UTC)' }],
    'dbo.IptalFaturaElogo': ['Faturanın son e-Logo sorgusundaki durumu: alıcının yanıtı ve varsa iptal bilgisi.', { FaturaNo: 'Resmî fatura numarası', Iptal: '1: e-Logo’da iptal edilmiş, 0: değil', Bulundu: '1: e-Logo’da var, 0: yok, boş: alıcı yanıtı henüz sorulmadı', Yanit: 'Alıcının yanıtı. 0: yok, 1: kabul, 2: red, 3: 8 gün geçtiği için otomatik kabul, 4: iade edilmiş ya da temel fatura, boş: öğrenilemedi', BelgeKodu: 'GİB durum kodu (1300: tamamlandı)', BelgeAciklama: 'GİB durum açıklaması ya da yanıtın öğrenilememe nedeni', Ettn: 'Faturanın ETTN’si', Neden: '1: KEP, 2: noter, 3: GİB Portal', Aciklama: 'e-Logo’daki açıklama', IptalGunu: 'İptal günü', Sorgulayan: 'Sorgulayan kullanıcı', Zaman: 'Sorgu zamanı (UTC)' }],
  }],
  ['Fatura Kontrol ve Fatura Eşleştirme', {
    'dbo.ElogoBelge': ['e-Logo’dan öğrenilen giden e-Fatura ve e-Arşiv belgeleri.', { Ettn: 'Belgenin ETTN’si', FaturaNo: 'Resmî fatura numarası', Tur: 'E_FATURA ya da E_ARSIV', Gun: 'Belge günü', Kod: 'e-Logo durum kodu (1300: tamamlandı)', Aciklama: 'Durum açıklaması', Iptal: '1 ise e-Logo’da iptal', Zaman: 'Son sorgu zamanı (UTC)', Yanit: 'Alıcının yanıtı. 0: yok, 1: kabul, 2: red, 3: otomatik kabul, 4: temel ya da iade edilmiş fatura, boş: sorulmadı', KepIptal: '1 ise KEP, noter ya da GİB Portal ile iptal' }],
    'dbo.ElogoGelen': ['e-Logo’ya gelen e-Faturalar; bilgiler faturanın içinden okunur.', { Ettn: 'Faturanın ETTN’si', FaturaNo: 'Resmî fatura numarası', Gun: 'Fatura tarihi', VergiNo: 'Satıcının vergi ya da TC numarası', Unvan: 'Satıcının adı', Tutar: 'Ödenecek tutar', ParaBirimi: 'Para birimi', Senaryo: 'TEMELFATURA, TICARIFATURA…', Yanit: 'Verilen yanıt; ElogoBelge ile aynı kodlar', KepIptal: '1 ise KEP, noter ya da GİB Portal ile iptal', Zaman: 'Öğrenildiği an (UTC)' }],
    'dbo.ElogoGelenTarama': ['Hangi günün gelen faturaları e-Logo’dan ne zaman tarandı.', { Gun: 'Taranan gün', Zaman: 'Taramanın bittiği an (UTC)' }],
    'dbo.ElogoTarama': ['Hangi günün belgeleri e-Logo’dan ne zaman tarandı.', { Gun: 'Taranan gün', Belge: 'O günün e-Logo’daki belge sayısı', Zaman: 'Taramanın bittiği an (UTC)' }],
  }],
  ['Ayar ve kayıt', {
    'dbo.AppSettings': ['Genel ayarlar (ör. mutabakatta izin verilen fark).', { SettingKey: 'Ayarın adı', SettingValue: 'Değeri' }],
    'dbo.DepotCashDeviceSettings': ['Deponun para sayma cihazı.', { DeviceIp: 'Cihazın adresi', DeviceUser: 'Cihaz kullanıcısı', DevicePassword: 'Cihaz şifresi (açık yazılı durur; yedeği paylaşmayın)' }],
    'dbo.UiEventLog': ['Ekranda görülen hata ve uyarıların kaydı.', { Id: 'Sıra numarası', EventType: 'Kaydın türü', Message: 'Mesaj', ContextJson: 'Ek bilgi' }],
  }],
]

const TABLOLAR = Object.assign({}, ...BOLUMLER.map(([, t]) => t))
export const tabloAciklama = (tablo) => TABLOLAR[tablo]?.[0]
export const alanAciklama = (tablo, alan) => TABLOLAR[tablo]?.[1][alan] ?? ORTAK[alan]
