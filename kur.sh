#!/usr/bin/env bash
# Dino Hesap'ı Docker ile kurar ya da günceller. Ubuntu'da: ./kur.sh
set -euo pipefail
cd "$(dirname "$0")"
dur() { printf '\n%s\n' "$*" >&2; exit 1; }

docker compose version >/dev/null 2>&1 || dur "Docker kurulu değil. Kurulum: https://docs.docker.com/engine/install/ubuntu/"
command -v curl >/dev/null || dur "curl kurulu değil: sudo apt install curl"
docker info >/dev/null 2>&1 || dur "Docker'a erişilemiyor. sudo ./kur.sh ile çalıştırın."

ilk=
if [ ! -f .env ]; then
  cp .env.example .env
  ilk=1
fi
chmod 600 .env
sed -i 's/\r$//' .env
for ad in AUTH_TOKEN_SECRET ADMIN_SECRET AKTARIM_ANAHTAR; do
  if grep -q "^$ad=\$" .env; then sed -i "s/^$ad=\$/$ad=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')/" .env; fi
done
if [ -n "$ilk" ]; then
  printf '\n.env dosyası oluşturuldu. Veritabanı, Netsis, Manim ve ISMS bilgilerini yazın:\n\n  nano .env\n\nSonra yeniden çalıştırın: ./kur.sh\n'
  exit 0
fi
for ad in SQL_SERVER SQL_USER SQL_PASSWORD; do
  if ! grep -Eq "^$ad=.+" .env; then dur ".env içinde $ad boş. Doldurup yeniden çalıştırın."; fi
done

oku() { sed -n "s/^$1=//p" .env | tail -1 | tr -d "'\" "; }
site=$(oku SITE_ADRESI)
if [ -n "$site" ] && ! printf '%s' "$site" | grep -Eq '^([a-z0-9-]+\.)+[a-z]{2,}$'; then
  dur ".env içindeki SITE_ADRESI yalnızca küçük harfle alan adı olmalı, örneğin hesap.firmaniz.com (yazılan: $site)"
fi
# Elle çalıştırılan docker compose komutları da aynı parçaları açsın diye .env'e yazılır.
sed -i '/^COMPOSE_PROFILES=/d' .env
if [ -n "$(tail -c1 .env)" ]; then echo >> .env; fi
if [ -n "$site" ]; then printf 'COMPOSE_PROFILES=https\n' >> .env; else docker compose --profile https rm -sf https >/dev/null 2>&1 || true; fi

# Netsis'ten geri alınan belgelerin yedeği; servis 1654 numaralı kullanıcıyla yazar.
mkdir -p netsis-yedek
if [ "$(stat -c %u netsis-yedek)" != 1654 ]; then chown 1654 netsis-yedek 2>/dev/null || sudo chown 1654 netsis-yedek; fi

docker compose up -d --build --wait || dur "Uygulama açılmadı. Ayrıntı: docker compose logs --tail 50"
docker compose exec api node kurulum.mjs || dur "Kurulum tamamlanmadı. .env içindeki bilgileri düzeltip yeniden çalıştırın."

port=$(oku WEB_PORT)
printf '\nHazır: http://%s:%s\n' "$(hostname -I | cut -d' ' -f1)" "${port:-8090}"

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
