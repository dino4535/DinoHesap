#!/usr/bin/env bash
# Dino Hesap'ı Docker ile kurar ya da günceller. Ubuntu'da: ./kur.sh
set -euo pipefail
cd "$(dirname "$0")"
dur() { printf '\n%s\n' "$*" >&2; exit 1; }

docker compose version >/dev/null 2>&1 || dur "Docker kurulu değil. Kurulum: https://docs.docker.com/engine/install/ubuntu/"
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

# Netsis'ten geri alınan belgelerin yedeği; servis 1654 numaralı kullanıcıyla yazar.
mkdir -p netsis-yedek
if [ "$(stat -c %u netsis-yedek)" != 1654 ]; then chown 1654 netsis-yedek 2>/dev/null || sudo chown 1654 netsis-yedek; fi

docker compose up -d --build --wait || dur "Uygulama açılmadı. Ayrıntı: docker compose logs --tail 50"
docker compose exec api node kurulum.mjs || dur "Kurulum tamamlanmadı. .env içindeki bilgileri düzeltip yeniden çalıştırın."

port=$(sed -n 's/^WEB_PORT=\([0-9]\+\).*/\1/p' .env)
printf '\nHazır: http://%s:%s\n' "$(hostname -I | cut -d' ' -f1)" "${port:-8090}"
