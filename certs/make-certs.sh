#!/usr/bin/env bash
# Erzeugt ein lokales CA-Zertifikatpaar für NetTune im LAN.
#
# Warum? Chrome Android erlaubt PWA-Installationen ("Als App installieren")
# nur über HTTPS. Ein lokales CA-Zertifikat reicht dafür aus – die CA-Datei
# ca.pem muss anschließend auf jedem Gerät (Handy, Laptop) installiert werden.
#
# Aufruf:   ./certs/make-certs.sh [IP oder Hostname ...]
# Beispiele:
#   ./certs/make-certs.sh                          # nutzt lokale IP + localhost
#   ./certs/make-certs.sh 192.168.178.102 radio.lan
#
# Danach:   docker compose restart webradio   (Server nutzt dann automatisch HTTPS)
# Rückgängig: Zertifikate löschen (rm certs/*.pem) und Neustart – wieder HTTP.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v openssl >/dev/null 2>&1; then
  echo "openssl nicht gefunden – bitte installieren (z. B. sudo apt install openssl)." >&2
  exit 1
fi

# Standardsan: lokale IP des Hosts + localhost
HOSTS=("${@}")
if [ ${#HOSTS[@]} -eq 0 ]; then
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
  [ -n "${LAN_IP}" ] && HOSTS+=("${LAN_IP}")
  HOSTS+=("localhost")
fi

SAN="DNS:localhost"
for h in "${HOSTS[@]}"; do
  [ "${h}" = "localhost" ] && continue
  case "${h}" in
    [0-9]*.[0-9]*.[0-9]*.[0-9]*) SAN="${SAN},IP:${h}" ;;
    *) SAN="${SAN},DNS:${h}" ;;
  esac
done

echo "Zertifikate für: ${HOSTS[*]}"

# 1) lokale CA
openssl req -x509 -newkey rsa:4096 -sha256 -nodes -days 3650 \
  -keyout ca-key.pem -out ca.pem \
  -subj "/CN=NetTune Local CA/O=NetTune" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null

# 2) Server-Zertifikat, signiert von der CA
openssl req -newkey rsa:2048 -nodes -keyout key.pem -out req.pem \
  -subj "/CN=NetTune" 2>/dev/null
cat > ext.cnf <<EOF
subjectAltName=${SAN}
extendedKeyUsage=serverAuth
keyUsage=digitalSignature,keyEncipherment
basicConstraints=CA:FALSE
EOF
openssl x509 -req -in req.pem -CA ca.pem -CAkey ca-key.pem -CAcreateserial \
  -days 825 -sha256 -extfile ext.cnf -out cert.pem 2>/dev/null

# Vollständige Kette (Zertifikat + CA) – Android/Chrome akzeptiert beides
cat cert.pem ca.pem > fullchain.pem
rm -f req.pem ext.cnf ca.srl

echo
echo "Fertig. Dateien in $(pwd):"
echo "  ca.pem       CA-Zertifikat – AUF JEDEM GERÄT INSTALLIEREN"
echo "  cert.pem     Server-Zertifikat (vom Container genutzt)"
echo "  key.pem      privater Schlüssel (gehört in keinen Export!)"
echo "  fullchain.pem identisch mit cert.pem+ca (unbennotigt, nur zur Info)"
echo
echo "Android: ca.pem aufs Handy kopieren → Einstellungen → Sicherheit → Verschlüsselung"
echo "         und Anmeldedaten → Installiertes Zertifikat → CA-Zertifikat → ca.pem"
echo "Ubuntu:  sudo cp ca.pem /usr/local/share/ca-certificates/nettune-ca.crt"
echo "         sudo update-ca-certificates"
echo "Danach:  docker compose restart webradio"