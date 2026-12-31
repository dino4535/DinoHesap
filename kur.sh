#!/usr/bin/env bash
# Dino Hesap'ı Ubuntu'da Docker ile kurar ya da günceller. Soru sormaz; bütün bilgiler .env dosyasındadır.
#   ./kur.sh          .env'e göre derler ve açar
#   ./kur.sh zorla    boş bellek az olsa da derler
set -euo pipefail
cd "$(dirname "$0")"
dur() { printf '\n%s\n' "$*" >&2; exit 1; }
case "${1:-}" in '' | zorla) ;; *) dur "Kullanım: ./kur.sh  ya da  ./kur.sh zorla" ;; esac

# Docker'a erişim yoksa yönetici olarak yeniden başlar (şifrenizi sorar).
if [ "$(id -u)" != 0 ] && ! docker info >/dev/null 2>&1; then
  command -v sudo >/dev/null || dur "Yönetici olarak çalıştırın (root)."
  exec sudo bash ./kur.sh "$@"
fi
docker compose version >/dev/null 2>&1 || dur "Docker ve Compose eklentisi gerekli: https://docs.docker.com/engine/install/ubuntu/"
docker info >/dev/null 2>&1 || dur "Docker çalışmıyor. Ayrıntı: sudo systemctl status docker"

# sudo ile indirilen klasörün sahibi root olur; ayarlar yazılamaz.
if [ ! -w . ] || { [ -e .env ] && [ ! -w .env ]; }; then
  dur "Bu klasöre yazma izniniz yok. Sahibini kendiniz yapıp yeniden çalıştırın: sudo chown -R \"\$USER\": \"$PWD\""
fi
if [ ! -f .env ]; then
  (umask 077 && cp .env.example .env)
  dur ".env dosyası oluşturuldu. Bilgileri doldurup yeniden çalıştırın: nano .env"
fi
chmod 600 .env
sed -i 's/\r$//' .env
if [ -n "$(tail -c1 .env)" ]; then echo >> .env; fi
oku() { sed -n "s/^$1=//p" .env | tail -1 | tr -d "'\" "; }
for ad in AUTH_TOKEN_SECRET ADMIN_SECRET AKTARIM_ANAHTAR; do
  if [ -z "$(oku $ad)" ]; then
    sed -i "/^$ad=/d" .env
    printf '%s=%s\n' "$ad" "$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')" >> .env
  fi
done

eksik=
for ad in SQL_SERVER SQL_USER SQL_PASSWORD SQL_DATABASE; do
  if [ -z "$(oku $ad)" ]; then eksik="$eksik $ad"; fi
done
[ -z "$eksik" ] || dur ".env içinde boş kalanlar:$eksik. Doldurup yeniden çalıştırın: nano .env"
for ad in SQL_SERVER NETSIS_SQL_SERVER CARI2_SQL_SERVER; do
  if oku $ad | grep -Eiq '^(tcp:)?(localhost|127\.|\.($|\\))'; then
    dur ".env içindeki $ad \"localhost\" olamaz; uygulama Docker içinde çalışır. SQL Server'ın ağ adresini yazın, bu sunucudaysa: $(hostname -I | cut -d' ' -f1)"
  fi
done
site=$(oku SITE_ADRESI)
if [ -n "$site" ] && ! printf '%s' "$site" | grep -Eq '^([a-z0-9-]+\.)+[a-z]{2,}$'; then
  dur ".env içindeki SITE_ADRESI yalnızca küçük harfle alan adı olmalı, örneğin hesap.firmaniz.com (yazılan: $site)"
fi
# Elle çalıştırılan docker compose komutları da aynı parçaları açsın diye .env'e yazılır.
sed -i '/^COMPOSE_PROFILES=/d' .env
if [ -n "$site" ]; then printf 'COMPOSE_PROFILES=https\n' >> .env; else docker compose --profile https rm -sf https >/dev/null 2>&1 || true; fi

# Derleme sırasında bellek biterse Linux aynı sunucudaki başka programları (ör. SQL Server) kapatabilir.
bellek=$(awk '/^(MemAvailable|SwapFree)/ {t += $2} END {print int(t / 1024)}' /proc/meminfo)
if [ "$bellek" -lt 2000 ] && [ "${1:-}" != zorla ]; then
  dur "Boş bellek ve takas alanı toplam $bellek MB; derlerken sunucudaki başka programlar kapanabilir. Takas alanı ekleyin (README: Kurulum) ya da ./kur.sh zorla"
fi

# Önce derlenir: hata olursa çalışan sürüm olduğu gibi kalır. Bellek yetsin diye parçalar birer birer derlenir.
for parca in aktarim api web; do
  printf '\n%s derleniyor...\n' "$parca"
  docker compose build "$parca" || dur "$parca derlenemedi; çalışan bir sürüm varsa o açık kaldı. İnternet bağlantısını denetleyip yeniden çalıştırın: ./kur.sh"
done
if ! docker compose up -d --remove-orphans --wait; then
  docker compose logs --tail 15 api aktarim web >&2 || true
  dur "Uygulama açılmadı, nedeni yukarıda. 'port is already allocated' yazıyorsa .env içindeki WEB_PORT'u değiştirin."
fi
kod=0
docker compose exec -T api node kurulum.mjs || kod=$?
if [ "$kod" = 3 ]; then
  printf '\nNetsis sunucusu eski bir şifreleme sürümü kullanıyor olabilir. .env içindeki NETSIS_OPENSSL_CONF satırının başındaki # işaretini kaldırıp yeniden çalıştırın: ./kur.sh\n'
fi

port=$(oku WEB_PORT)
printf '\nHazır: http://%s:%s\nAyarları değiştirmek için .env dosyasını düzenleyip yeniden çalıştırın: ./kur.sh\n' "$(hostname -I | cut -d' ' -f1)" "${port:-8090}"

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
