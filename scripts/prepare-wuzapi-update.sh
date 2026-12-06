#!/usr/bin/env bash
# Подготовка проверяемого кандидата WuzAPI в отдельной рабочей копии.
# Использование: bash scripts/prepare-wuzapi-update.sh --source /path/to/wuzapi [--output /tmp/candidate] [--test] [--build]
# Сервис не запускается: применение образа и окно обслуживания — отдельный шаг.
set -euo pipefail
wa_repo_root=$(cd -- "$(dirname -- "$0")/.." && pwd)
wa_source= wa_output= wa_test=0 wa_build=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --source) wa_source=${2:?Укажите репозиторий WuzAPI}; shift 2 ;;
    --output) wa_output=${2:?Укажите пустой каталог кандидата}; shift 2 ;;
    --test) wa_test=1; shift ;;
    --build) wa_build=1; wa_test=1; shift ;;
    *) echo "Неизвестный параметр: $1" >&2; exit 2 ;;
  esac
done
[[ -n "$wa_source" ]] || { echo 'Нужен --source /path/to/wuzapi' >&2; exit 2; }
if [[ "$wa_test" == 1 ]]; then
  if [[ -n "$(docker ps --filter label=com.docker.compose.service=wuzapi --format '{{.ID}}')" ]]; then
    echo 'Сборку и тесты выполняйте на отдельном хосте: здесь работает WuzAPI с пользовательскими сессиями.' >&2
    exit 2
  fi
fi
wa_revision=$(tr -d '\r\n' < "$wa_repo_root/ops/wuzapi/upstream-revision")
[[ "$wa_revision" =~ ^[0-9a-f]{40}$ ]] || { echo 'Неверная закреплённая версия' >&2; exit 2; }
wa_patch=$wa_repo_root/ops/wuzapi/finuchet.patch
[[ -f "$wa_patch" ]] || { echo 'Нет проверенного патча FinUchet' >&2; exit 2; }
if [[ -z "$wa_output" ]]; then wa_output=$(mktemp -d "${TMPDIR:-/tmp}/finuchet-wuzapi-candidate.XXXXXX"); fi
if [[ -e "$wa_output" && ( ! -d "$wa_output" || -n "$(ls -A "$wa_output")" ) ]]; then
  echo 'Каталог кандидата должен быть пустым' >&2; exit 2
fi
# Получаем только закреплённый коммит, рабочие файлы исходного репозитория не меняем.
if ! git -C "$wa_source" cat-file -e "$wa_revision^{commit}" 2>/dev/null; then
  git -C "$wa_source" fetch --no-tags origin "$wa_revision"
fi
git -C "$wa_source" worktree add --detach "$wa_output" "$wa_revision"
git -C "$wa_output" apply --check "$wa_patch"
git -C "$wa_output" apply "$wa_patch"
printf 'Кандидат: %s\nВерсия: %s\n' "$wa_output" "$wa_revision"
if [[ "$wa_test" == 1 ]]; then
  wa_cache=$(mktemp -d "${TMPDIR:-/tmp}/finuchet-wuzapi-test-cache.XXXXXX")
  mkdir -p "$wa_cache/mod" "$wa_cache/build"
  wa_go_version=$(awk '/^go / { split($2,v,"."); print v[1] "." v[2]; exit }' "$wa_output/go.mod")
  wa_go_image="golang:${wa_go_version}-bookworm"
  docker run --rm --cpus=2 --memory=3g -v "$wa_output:/src:ro" -v "$wa_cache/mod:/go/pkg/mod" \
    -w /src "$wa_go_image" go mod download
  # Тесты не имеют внешней сети, рабочих ключей и доступа к томам сервиса.
  docker run --rm --network=none --cpus=2 --memory=3g -v "$wa_output:/src:ro" \
    -v "$wa_cache/mod:/go/pkg/mod" -v "$wa_cache/build:/root/.cache/go-build" \
    -e GOPROXY=off -w /src "$wa_go_image" sh -c 'go test -p 2 ./... && go build -p 2 -o /tmp/wuzapi .'
fi
if [[ "$wa_build" == 1 ]]; then
  docker build -t "finuchet/wuzapi:candidate-${wa_revision:0:12}" "$wa_output"
fi
printf 'Подготовка завершена. Рабочий сервис и его сессии не изменены.\n'
