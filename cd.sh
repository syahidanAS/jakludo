#!/usr/bin/env bash
# Deploy production PlayGo ke tag release tertentu. Dijalankan di server production, dari folder repo:
#   bash cd.sh v1.2.3
# Dipanggil otomatis oleh .github/workflows/cd.yml (self-hosted runner di server) saat tag v* di-push,
# tapi bisa juga manual. Setup dan alur lengkap: docs/DEPLOY.md.
#
# Langkah: ambil tag dari origin, pastikan commit tag ada di main, checkout tag, build image
# devgate/playgo:latest (dipakai docker-compose.yml lewat `image:`) selagi container lama tetap jalan,
# ganti container, tunggu /health. Image yang sedang jalan disimpan dulu sebagai devgate/playgo:previous;
# bila versi baru gagal sehat, image dan commit itu dipulihkan. Migrasi database tidak ikut dibatalkan
# (migrasi hanya menambah).
#
# Seluruh isi dibungkus main() dan dipanggil di baris terakhir: git checkout di tengah jalan bisa mengganti
# file ini, dan bash yang sudah membaca seluruh fungsi tidak terpengaruh.

set -euo pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log() {
    printf "%b%s%b\n" "$1" "$2" "$NC"
}

info() {
    log "$BLUE" "[INFO] $*"
}

warn() {
    log "$YELLOW" "[WARN] $*"
}

success() {
    log "$GREEN" "[ OK ] $*"
}

error() {
    log "$RED" "[FAIL] $*"
}

die() {
    error "$*"
    exit 1
}

SERVICE="jakludo"
CONTAINER="jakludo-app"
IMAGE="devgate/playgo"
PLATFORM="${PLATFORM:-linux/amd64}"
HEALTH_TIMEOUT_SEC="${HEALTH_TIMEOUT_SEC:-120}"
MAIN_BRANCH="${MAIN_BRANCH:-main}"
LOCK_FILE="${TMPDIR:-/tmp}/jakludo-cd.lock"

# Container sehat bila /health menjawab dari dalam container (wget ada di image node:alpine).
wait_healthy() {
    waited=0
    while [ "$waited" -lt "$HEALTH_TIMEOUT_SEC" ]; do
        # Port dibaca dari env container (PORT di .env, default 5172)
        if docker exec "$CONTAINER" sh -c 'wget -q --spider "http://localhost:${PORT:-5172}/health"' >/dev/null 2>&1; then
            return 0
        fi
        sleep 3
        waited=$((waited + 3))
    done
    return 1
}

# Argumen: commit sebelumnya, 1 bila ada image sebelumnya (devgate/playgo:previous), 0 bila tidak.
rollback() {
    warn "Memulihkan versi sebelumnya ($(git rev-parse --short "$1"))..."
    git -c advice.detachedHead=false checkout -q "$1"
    if [ "$2" = 1 ]; then
        docker tag "$IMAGE:previous" "$IMAGE:latest"
        docker compose up -d "$SERVICE"
        if wait_healthy; then
            warn "Versi sebelumnya kembali berjalan."
        else
            error "Versi sebelumnya juga tidak sehat. Cek: docker compose logs $SERVICE"
        fi
    else
        warn "Tidak ada image sebelumnya untuk dipulihkan."
    fi
}

main() {
    tag="${1:-}"
    [[ -n "$tag" ]] || die "Pakai: bash cd.sh <tag-release>, contoh bash cd.sh v1.2.3"
    [[ "$tag" =~ ^v[0-9A-Za-z._-]+$ ]] || die "Nama tag tidak valid: $tag"

    cd "$(dirname "$0")"
    command -v docker >/dev/null 2>&1 || die "docker tidak ditemukan."
    docker compose version >/dev/null 2>&1 || die "docker compose (v2) tidak ditemukan."
    [ -f .env ] || die ".env tidak ada di $(pwd). Buat dulu dari .env.example."

    # Satu deploy dalam satu waktu
    if command -v flock >/dev/null 2>&1; then
        exec 9>"$LOCK_FILE"
        flock -n 9 || die "Deploy lain sedang berjalan."
    fi

    if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
        die "Ada perubahan lokal pada file yang dilacak git. Bersihkan dulu sebelum deploy."
    fi

    info "Mengambil tag $tag dari origin..."
    git fetch --quiet --tags --force origin
    git fetch --quiet origin "$MAIN_BRANCH"
    git rev-parse --verify --quiet "refs/tags/$tag^{commit}" >/dev/null || die "Tag $tag tidak ditemukan di origin."
    git merge-base --is-ancestor "refs/tags/$tag" "origin/$MAIN_BRANCH" \
        || die "Commit tag $tag belum ada di $MAIN_BRANCH. Merge dulu ke $MAIN_BRANCH."

    prev_commit="$(git rev-parse HEAD)"
    # Image yang sedang dipakai container disimpan sebagai :previous untuk rollback
    has_previous=0
    if docker inspect "$CONTAINER" >/dev/null 2>&1; then
        docker tag "$(docker inspect -f '{{.Image}}' "$CONTAINER")" "$IMAGE:previous"
        has_previous=1
    fi

    info "Checkout $tag ($(git rev-parse --short "refs/tags/$tag"))..."
    git -c advice.detachedHead=false checkout -q "refs/tags/$tag"

    # Build dulu selagi container lama masih melayani pemain; downtime hanya saat container diganti.
    info "Build image baru..."
    if ! docker build --target=production --platform "$PLATFORM" -t "$IMAGE:latest" .; then
        error "Build gagal. Container lama tidak disentuh."
        git -c advice.detachedHead=false checkout -q "$prev_commit"
        exit 1
    fi

    info "Mengganti container..."
    docker compose up -d "$SERVICE"

    info "Menunggu /health (maks $HEALTH_TIMEOUT_SEC detik)..."
    if ! wait_healthy; then
        error "Versi $tag tidak sehat. Log terakhir:"
        docker compose logs --tail 50 "$SERVICE" || true
        rollback "$prev_commit" "$has_previous"
        exit 1
    fi

    # Hanya image tanpa tag (sisa build lama) yang dihapus; image yang dipakai container aman.
    docker image prune -f >/dev/null || true
    success "Production berjalan di $tag."
}

main "$@"; exit $?
