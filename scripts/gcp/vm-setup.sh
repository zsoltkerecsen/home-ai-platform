#!/usr/bin/env bash
# A VM-en futtatandó: Docker telepítése, a repó letöltése, .env létrehozása.
# Debian 13-ra (és az otthoni Debian szerverre is) jó.
set -euo pipefail
REPO="${REPO:-https://github.com/zsoltkerecsen/home-ai-platform.git}"
DIR="${DIR:-/opt/home-ai}"

sudo apt-get update
sudo apt-get install -y ca-certificates curl git openssl
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sudo sh
fi
sudo usermod -aG docker "$USER"

# 2 GB swap, hogy a 4 GB-os gépen se álljon le semmi memóriahiány miatt.
if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
fi

sudo mkdir -p "$DIR" && sudo chown "$USER" "$DIR"
[[ -d "$DIR/.git" ]] || git clone "$REPO" "$DIR"
cd "$DIR"
[[ -e .env ]] || ./scripts/init-env.sh
echo "Kész. Töltsd ki a $DIR/.env fájlt (cím, API-kulcsok, tunnel token), majd: docker compose --profile tunnel up -d --build"
echo "(Jelentkezz ki és be, hogy a docker csoporttagság érvényes legyen.)"
