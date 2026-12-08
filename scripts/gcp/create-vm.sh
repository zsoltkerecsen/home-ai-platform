#!/usr/bin/env bash
# GCP virtuális gép létrehozása a Home AI-hoz. Csak akkor futtasd, ha eldöntötted:
# költséggel jár (e2-medium + 30 GB lemez kb. 25–35 USD/hó, a GCP árkalkulátorban ellenőrizendő).
# Előfeltétel: gcloud telepítve és bejelentkezve (gcloud auth login), kiválasztott projekt.
# Használat: PROJECT=home-ai-123 scripts/gcp/create-vm.sh
set -euo pipefail
PROJECT="${PROJECT:?Add meg a GCP projektet: PROJECT=...}"
ZONE="${ZONE:-europe-west3-b}"        # Frankfurt; EU-ban maradnak az adatok
NAME="${NAME:-home-ai}"
MACHINE="${MACHINE:-e2-medium}"       # 2 vCPU, 4 GB RAM
DISK_GB="${DISK_GB:-30}"

gcloud config set project "$PROJECT"
gcloud services enable compute.googleapis.com

gcloud compute instances create "$NAME" \
  --zone="$ZONE" \
  --machine-type="$MACHINE" \
  --image-family=debian-13 --image-project=debian-cloud \
  --boot-disk-size="${DISK_GB}GB" --boot-disk-type=pd-balanced \
  --shielded-secure-boot --shielded-vtpm --shielded-integrity-monitoring \
  --metadata=enable-oslogin=TRUE \
  --tags=home-ai

# Nincs nyitott bejövő port: a forgalom a Cloudflare Tunnelen érkezik (kimenő kapcsolat).
# SSH a Google IAP-on át: gcloud compute ssh home-ai --zone ZONE --tunnel-through-iap
gcloud compute firewall-rules create allow-iap-ssh-home-ai \
  --network=default --direction=INGRESS --action=allow --rules=tcp:22 \
  --source-ranges=35.235.240.0/20 --target-tags=home-ai 2>/dev/null || true

# Napi lemezpillanatkép, 14 napig megtartva.
REGION="${ZONE%-*}"
gcloud compute resource-policies create snapshot-schedule home-ai-daily \
  --region="$REGION" --daily-schedule --start-time=02:00 --max-retention-days=14 2>/dev/null || true
gcloud compute disks add-resource-policies "$NAME" --zone="$ZONE" --resource-policies=home-ai-daily

echo "Kész. Következő lépés: gcloud compute ssh $NAME --zone $ZONE --tunnel-through-iap, majd scripts/gcp/vm-setup.sh"
