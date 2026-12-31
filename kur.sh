#!/usr/bin/env bash
# Dino Hesap'ı Ubuntu'da Docker ile kurar ya da günceller.
#   ./kur.sh           ilk seferde ayarları sorar, veritabanını oluşturur ve uygulamayı açar; sonra günceller
#   ./kur.sh ayarlar   ayarları yeniden sorar
#   ./kur.sh yedek-yukle DinoHesap_….bak   başka bilgisayarda alınan yedeği Yönetim > Yedekler listesine koyar
set -euo pipefail
if [ "${1:-}" = yedek-yukle ] && [ -n "${2:-}" ]; then set -- "$1" "$(realpath -m -- "$2")"; fi
cd "$(dirname "$0")"
dur() { printf '\n%s\n' "$*" >&2; exit 1; }
evet() { local x; read -r -p "$1 (e/h) [$2]: " x || x=h; [[ "${x:-$2}" == [eE]* ]]; }
case "${1:-}" in '' | ayarlar | yedek-yukle) ;; *) dur "Kullanım: ./kur.sh  ya da  ./kur.sh ayarlar  ya da  ./kur.sh yedek-yukle DOSYA.bak" ;; esac

# Docker'a erişim yoksa yönetici olarak yeniden başlar (şifrenizi sorar).
if [ "$(id -u)" != 0 ] && ! docker info >/dev/null 2>&1; then
  command -v sudo >/dev/null || dur "Yönetici olarak çalıştırın (root)."
  exec sudo bash ./kur.sh "$@"
fi

if ! docker compose version >/dev/null 2>&1 || ! docker buildx version >/dev/null 2>&1 || ! command -v curl >/dev/null; then
  command -v apt-get >/dev/null || dur "Docker Engine, Compose eklentisi ve curl gerekli: https://docs.docker.com/engine/install/"
  paketler="ca-certificates curl"
  if ! command -v docker >/dev/null; then paketler="$paketler docker.io docker-compose-v2 docker-buildx"
  elif ! docker compose version >/dev/null 2>&1 || ! docker buildx version >/dev/null 2>&1; then
    # Docker'ın kendi deposundan kurulduysa eklentilerin adı farklıdır; iki kaynağın paketleri karıştırılmaz.
    if dpkg -s docker-ce >/dev/null 2>&1; then paketler="$paketler docker-compose-plugin docker-buildx-plugin"; else paketler="$paketler docker-compose-v2 docker-buildx"; fi
  fi
  [ "$(id -u)" = 0 ] || dur "Eksik paketler var, yönetici olarak çalıştırın: sudo ./kur.sh"
  evet "Gerekli paketler kurulacak: $paketler. Devam edilsin mi?" e || dur "Kurulum durduruldu."
  apt-get update -q </dev/null
  # shellcheck disable=SC2086
  DEBIAN_FRONTEND=noninteractive apt-get install -y -q $paketler </dev/null || dur "Paketler kurulamadı. Ubuntu 22.04 ya da üstü ve internet bağlantısı gerekir."
fi
if ! docker info >/dev/null 2>&1; then
  systemctl enable --now docker >/dev/null 2>&1 || true
  for _ in $(seq 1 30); do if docker info >/dev/null 2>&1; then break; fi; sleep 1; done
  docker info >/dev/null 2>&1 || dur "Docker çalışmıyor. Ayrıntı: sudo systemctl status docker"
fi

oku() { sed -n "s/^$1=//p" .env | tail -1 | tr -d "'\" "; }
koy() { sed -i "/^$1=/d" .env; printf '%s=%s\n' "$1" "$2" >> .env; }

if [ "${1:-}" = yedek-yukle ]; then
  [ -f .env ] && [ -n "$(oku MSSQL_SA_PASSWORD)" ] || dur "Veritabanı bu yığında değil. Yedeği SQL Server'ınıza SSMS ile yükleyin."
  dosya=${2:-}
  [ -f "$dosya" ] || dur "Dosya bulunamadı: $dosya"
  ad=$(basename "$dosya")
  printf '%s' "$ad" | grep -Eq '^DinoHesap_[A-Za-z0-9_-]+\.bak$' || dur "Dosya adı DinoHesap_….bak olmalı (DinoHesap-Yedekle.bat bu adla kaydeder)."
  docker compose exec -T mssql test ! -e "/yedek/$ad" || dur "Bu adla bir yedek zaten var: $ad"
  docker compose cp "$dosya" "mssql:/yedek/$ad" && docker compose exec -T --user 0 mssql chown 10001:0 "/yedek/$ad" || dur "Yedek kopyalanamadı."
  printf '\nYedek listeye eklendi. Uygulamada Yönetim > Yedekler bölümünden "%s" yedeğine dönün.\n' "$ad"
  exit 0
fi

# Disk dolarsa Docker yarıda takılır, aynı diskteki diğer programlar da durur.
kok=$(docker info --format '{{.DockerRootDir}}')
bos=$(df -Pk "$kok" 2>/dev/null | awk 'NR==2 {print int($4 / 1048576)}') || bos=
if [ -n "$bos" ] && [ "$bos" -lt 8 ]; then
  evet "Docker'ın diskinde yalnızca $bos GB boş yer var; en az 8 GB önerilir. Yine de sürdürülsün mü?" h || dur "Yer açıp yeniden çalıştırın: ./kur.sh"
fi

# sudo ile indirilen klasörün sahibi root olur; ayarlar yazılamaz.
if [ ! -w . ] || { [ -e .env ] && [ ! -w .env ]; }; then
  dur "Bu klasöre yazma izniniz yok. Sahibini kendiniz yapıp yeniden çalıştırın: sudo chown -R \"\$USER\": \"$PWD\""
fi

# Derleme sırasında bellek biterse Linux aynı sunucudaki başka programları (ör. SQL Server) kapatabilir.
bellek=$(awk '/^(MemAvailable|SwapFree)/ {t += $2} END {print int(t / 1024)}' /proc/meminfo)
if [ "$bellek" -lt 2000 ]; then
  evet "Boş bellek ve takas alanı toplam $bellek MB. Derleme için en az 2000 MB önerilir; yetmezse sunucudaki başka programlar kapanabilir. Yine de sürdürülsün mü?" h || dur "Takas alanı ekleyip yeniden çalıştırın (README: Kurulum)."
fi

if [ ! -f .env ]; then
  (umask 077 && cp .env.example .env)
  printf 'KURULUM_YARIM=1\n' >> .env
fi
chmod 600 .env
sed -i 's/\r$//' .env
if [ -n "$(tail -c1 .env)" ]; then echo >> .env; fi
for ad in AUTH_TOKEN_SECRET ADMIN_SECRET AKTARIM_ANAHTAR; do
  if grep -q "^$ad=\$" .env; then sed -i "s/^$ad=\$/$ad=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')/" .env; fi
done

# Uygulamanın veritabanı: bu yığında ya da ağdaki bir SQL Server'da
if [ -z "$(oku SQL_SERVER)$(oku MSSQL_SA_PASSWORD)" ]; then
  [ -t 0 ] || dur "Ayarların sorulabilmesi için ./kur.sh dosyasını bir terminalde çalıştırın."
  printf '\nUygulamanın kendi veritabanı nerede dursun? (Netsis veritabanından ayrıdır)\n  1) Mevcut SQL Server: adresini ve bilgilerini siz yazarsınız\n  2) Bu sunucuda, uygulamayla birlikte kurulacak SQL Server Express\n'
  read -r -p "Seçiminiz [1]: " yer || yer=
  case "${yer:-1}" in 1 | 2) ;; *) dur "1 ya da 2 yazın. Yeniden çalıştırın: ./kur.sh" ;; esac
  if [ "${yer:-1}" = 2 ]; then
    [ "$(uname -m)" = x86_64 ] || dur "SQL Server yalnızca 64 bit Intel/AMD sunucuda çalışır. Mevcut bir SQL Server'ı seçin."
    [ "$(awk '/^MemTotal/ {print int($2 / 1024)}' /proc/meminfo)" -ge 3500 ] || evet "Sunucunun belleği 4 GB'tan az, SQL Server yavaş çalışabilir ya da açılmayabilir. Sürdürülsün mü?" h || dur "Kurulum durduruldu."
    if docker volume inspect dino-hesap_veritabani >/dev/null 2>&1; then
      dur "Bu sunucuda önceki kurulumun veritabanı duruyor, şifresi eski .env dosyasında. O dosyayı bu klasöre geri koyup yeniden çalıştırın."
    fi
    printf 'SQL Server 2022 Express ücretsizdir (veritabanı başına en çok 10 GB).\nMicrosoft lisans koşulları: https://mcr.microsoft.com/en-us/artifact/mar/mssql/server/about\n'
    evet "Lisans koşullarını kabul ediyor musunuz?" h || dur "Kabul edilmeden SQL Server kurulamaz. Mevcut bir SQL Server'ı da seçebilirsiniz."
    koy MSSQL_EULA Y
    koy MSSQL_SA_PASSWORD "Dh1-$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
  fi
fi
# Elle çalıştırılan docker compose komutları da aynı parçaları açsın diye .env'e yazılır.
profiller() {
  local p=
  if [ -n "$(oku MSSQL_SA_PASSWORD)" ]; then p=veritabani; fi
  if [ -n "$(oku SITE_ADRESI)" ]; then p="${p:+$p,}https"; fi
  if [ -n "$p" ]; then koy COMPOSE_PROFILES "$p"; else sed -i '/^COMPOSE_PROFILES=/d' .env; fi
}
profiller
if [ -n "$(oku MSSQL_SA_PASSWORD)" ]; then
  printf '\nVeritabanı sunucusu açılıyor, ilk seferde indirildiği için birkaç dakika sürebilir...\n'
  # Yeni volume'un sahibi root olur; SQL Server 10001 numaralı kullanıcıyla yazar.
  docker compose run --rm --no-deps -T --user 0 --entrypoint chown mssql 10001:0 /yedek || dur "SQL Server indirilemedi. İnternet bağlantısını denetleyin."
  docker compose up -d --wait mssql || dur "Veritabanı sunucusu açılmadı. Ayrıntı: docker compose logs --tail 50 mssql"
fi

eksik=
for ad in SQL_SERVER SQL_USER SQL_PASSWORD; do
  if ! grep -Eq "^$ad=.+" .env; then eksik=1; fi
done
ip=$(hostname -I 2>/dev/null | cut -d' ' -f1)
if [ -n "$eksik" ] || [ "${1:-}" = ayarlar ] || grep -q '^KURULUM_YARIM=1' .env; then
  [ -t 0 ] || dur "Ayarların sorulabilmesi için ./kur.sh dosyasını bir terminalde çalıştırın."
  printf '\nHazırlanıyor, ilk seferde birkaç dakika sürebilir...\n'
  docker compose build api || dur "Uygulama hazırlanamadı. İnternet bağlantısını denetleyin."
  # Pencere sorular sırasında kapatıldıysa o kap açık kalır.
  docker ps -aq --filter label=com.docker.compose.project=dino-hesap --filter label=com.docker.compose.oneoff=True | xargs -r docker rm -f >/dev/null
  # Sorular uygulamanın kabında çalışır: bağlantılar gerçekte kullanılacağı yerden denenir.
  docker compose run --rm --no-deps --user 0 -e SUNUCU_IP="$ip" -v "$PWD/.env:/ayar/.env" api node sihirbaz.mjs /ayar/.env \
    || dur "Ayarlar tamamlanmadı. Kaldığınız yerden sürdürmek için yeniden çalıştırın: ./kur.sh"
fi

site=$(oku SITE_ADRESI)
if [ -n "$site" ] && ! printf '%s' "$site" | grep -Eq '^([a-z0-9-]+\.)+[a-z]{2,}$'; then
  dur ".env içindeki SITE_ADRESI yalnızca küçük harfle alan adı olmalı, örneğin hesap.firmaniz.com (yazılan: $site)"
fi
profiller
if [ -z "$site" ]; then docker compose --profile https rm -sf https >/dev/null 2>&1 || true; fi

printf '\nUygulama kuruluyor...\n'
# Önce hazırlanır: internet kesilirse çalışan sürüm olduğu gibi kalır.
# Parçalar birer birer derlenir: aynı anda derlenince bellek yetmeyebilir.
for parca in aktarim api web; do docker compose build "$parca" || dur "Uygulama hazırlanamadı; çalışan bir sürüm varsa o açık kaldı. İnternet bağlantısını denetleyip yeniden çalıştırın: ./kur.sh"; done
docker compose up -d --wait || dur "Uygulama açılmadı. Yukarıda 'port is already allocated' yazıyorsa o numarayı başka bir program kullanıyor: ./kur.sh ayarlar ile değiştirin. Ayrıntı: docker compose logs --tail 50"
kod=0
docker compose exec api node kurulum.mjs || kod=$?
if [ "$kod" = 3 ] && ! grep -q '^NETSIS_OPENSSL_CONF=.' .env; then
  printf '\nNetsis sunucusu eski bir şifreleme sürümü kullanıyor olabilir. Eski sürüme (TLS 1.0/1.1) yalnızca Netsis bağlantısında izin verilebilir.\n'
  if evet "İzin verilsin mi?" e; then
    sed -i '/^#NETSIS_OPENSSL_CONF=/d; /^NETSIS_OPENSSL_CONF=/d' .env
    printf 'NETSIS_OPENSSL_CONF=/app/openssl-eski.cnf\n' >> .env
    docker compose up -d --wait || dur "Uygulama açılmadı. Ayrıntı: docker compose logs --tail 50"
    kod=0
    docker compose exec api node kurulum.mjs || kod=$?
  fi
fi
if [ "$kod" != 0 ] && [ "$kod" != 3 ]; then dur "Kurulum tamamlanmadı. Bilgileri düzeltmek için: ./kur.sh ayarlar"; fi

port=$(oku WEB_PORT)
printf '\nHazır: http://%s:%s\nAyarları değiştirmek için: ./kur.sh ayarlar\nŞifreler ve anahtarlar .env dosyasındadır; bir kopyasını güvenli bir yerde saklayın.\n' "${ip:-sunucu}" "${port:-8090}"

if [ -n "$site" ]; then
  kapi=$(oku HTTPS_PORT)
  kapi=${kapi:-443}
  printf 'Sertifika bekleniyor: %s\n' "$site"
  for _ in $(seq 1 12); do
    if curl -fsS -m 5 -o /dev/null --resolve "$site:$kapi:127.0.0.1" "https://$site:$kapi/api/health" 2>/dev/null; then
      printf 'Dış ağ adresi hazır: https://%s\n' "$site"
      exit 0
    fi
    sleep 5
  done
  dur "Sertifika alınamadı; ofis içi adres çalışıyor. Denetleyin: $site adı ofisin dış IP adresine gidiyor mu, modem 80 ve 443'ü bu sunucuya yönlendiriyor mu? Ayrıntı: docker compose logs --tail 30 https"
fi
