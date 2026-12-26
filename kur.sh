#!/usr/bin/env bash
# Dino Hesap'ı Ubuntu'da Docker ile kurar ya da günceller.
#   ./kur.sh           ilk seferde ayarları sorar, veritabanını oluşturur ve uygulamayı açar; sonra günceller
#   ./kur.sh ayarlar   ayarları yeniden sorar
set -euo pipefail
cd "$(dirname "$0")"
dur() { printf '\n%s\n' "$*" >&2; exit 1; }
evet() { local x; read -r -p "$1 (e/h) [$2]: " x || x=h; [[ "${x:-$2}" == [eE]* ]]; }
case "${1:-}" in '' | ayarlar) ;; *) dur "Kullanım: ./kur.sh  ya da  ./kur.sh ayarlar" ;; esac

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

# Disk dolarsa Docker yarıda takılır, aynı diskteki diğer programlar da durur.
kok=$(docker info --format '{{.DockerRootDir}}')
bos=$(df -Pk "$kok" 2>/dev/null | awk 'NR==2 {print int($4 / 1048576)}') || bos=
if [ -n "$bos" ] && [ "$bos" -lt 8 ]; then
  evet "Docker'ın diskinde yalnızca $bos GB boş yer var; en az 8 GB önerilir. Yine de sürdürülsün mü?" h || dur "Yer açıp yeniden çalıştırın: ./kur.sh"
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

oku() { sed -n "s/^$1=//p" .env | tail -1 | tr -d "'\" "; }
site=$(oku SITE_ADRESI)
if [ -n "$site" ] && ! printf '%s' "$site" | grep -Eq '^([a-z0-9-]+\.)+[a-z]{2,}$'; then
  dur ".env içindeki SITE_ADRESI yalnızca küçük harfle alan adı olmalı, örneğin hesap.firmaniz.com (yazılan: $site)"
fi
# Elle çalıştırılan docker compose komutları da aynı parçaları açsın diye .env'e yazılır.
sed -i '/^COMPOSE_PROFILES=/d' .env
if [ -n "$site" ]; then printf 'COMPOSE_PROFILES=https\n' >> .env; else docker compose --profile https rm -sf https >/dev/null 2>&1 || true; fi

# Netsis'ten geri alınan belgelerin yedeği; servis 1654 numaralı kullanıcıyla yazar.
mkdir -p netsis-yedek
if [ "$(stat -c %u netsis-yedek)" != 1654 ]; then chown 1654 netsis-yedek 2>/dev/null || sudo chown 1654 netsis-yedek; fi

printf '\nUygulama kuruluyor...\n'
# Önce hazırlanır: internet kesilirse çalışan sürüm olduğu gibi kalır.
docker compose build || dur "Uygulama hazırlanamadı; çalışan bir sürüm varsa o açık kaldı. İnternet bağlantısını denetleyip yeniden çalıştırın: ./kur.sh"
docker compose up -d --wait || dur "Uygulama açılmadı. Ayrıntı: docker compose logs --tail 50"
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
