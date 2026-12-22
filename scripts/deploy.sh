#!/usr/bin/env bash
#
# Обновление приложения на сервере.
#
#   bash scripts/deploy.sh          # стянуть origin/main, пересобрать, перезапустить pm2
#   bash scripts/deploy.sh --check  # только показать, какие коммиты будут применены
#   bash scripts/deploy.sh --force  # пересобрать и перезапустить, даже если обновлений нет
#
# Каталог на сервере — деплой-каталог: локальных коммитов в нём быть не должно.
# Если история разошлась, скрипт остановится и покажет, что именно мешает,
# ничего не удаляя и не перезаписывая.
set -euo pipefail

cd "$(dirname "$0")/.."
BRANCH="${DEPLOY_BRANCH:-main}"
PM2_APP="${PM2_APP:-packinglist}"

CHECK_ONLY=0
FORCE=0
for arg in "$@"; do
  case "$arg" in
    --check) CHECK_ONLY=1 ;;
    --force|-f) FORCE=1 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "Неизвестный аргумент: $arg" >&2; exit 2 ;;
  esac
done

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mОШИБКА: %s\033[0m\n' "$*" >&2; exit 1; }

REMOTE="origin/$BRANCH"
say "Каталог: $(pwd) (ветка $BRANCH)"

# --- 1. Незакоммиченные правки отслеживаемых файлов -------------------------
if ! git diff --quiet || ! git diff --cached --quiet; then
  git status --short
  die "есть незакоммиченные изменения в отслеживаемых файлах. Уберите их (git checkout -- .) или спрячьте (git stash)."
fi

# --- 2. Проверяем, не разошлась ли история ---------------------------------
git fetch origin "$BRANCH"

if ! git merge-base --is-ancestor HEAD "$REMOTE"; then
  echo "Коммиты, которые есть только на сервере:"
  git log --oneline "$REMOTE..HEAD" | sed 's/^/  /'
  echo
  echo "Коммиты, которые есть только в $REMOTE:"
  git log --oneline "HEAD..$REMOTE" | sed 's/^/  /'
  echo
  echo "Проверить, есть ли на сервере уникальные правки (пусто = правок нет, их можно выбросить):"
  echo "  git diff --stat $REMOTE...HEAD"
  echo
  die "история разошлась. Для деплой-каталога безопасный способ — сохранить бэкап и встать на $REMOTE:
  git branch backup-server-\$(date +%F-%H%M)
  git reset --hard $REMOTE
затем повторить: bash scripts/deploy.sh"
fi

OLD_HEAD="$(git rev-parse HEAD)"
NEW_HEAD="$(git rev-parse "$REMOTE")"
CHANGED=""

if [ "$OLD_HEAD" = "$NEW_HEAD" ]; then
  say "Обновлений нет: $(git log --oneline -1)"
  if [ "$FORCE" = 0 ]; then
    say "Код уже актуален. Для пересборки/перезапуска: bash scripts/deploy.sh --force"
    exit 0
  fi
else
  say "Обновление: $(git log --oneline -1 "$OLD_HEAD")  ->  $(git log --oneline -1 "$NEW_HEAD")"
  CHANGED="$(git diff --name-only "$OLD_HEAD" "$NEW_HEAD")"
  printf '%s\n' "$CHANGED" | sed 's/^/  /'

  if [ "$CHECK_ONLY" = 1 ]; then
    say "Режим --check: изменения не применялись."
    exit 0
  fi

  git merge --ff-only "$REMOTE"
fi

# --- 3. Зависимости ---------------------------------------------------------
if printf '%s\n' "$CHANGED" | grep -qE '^(package(-lock)?\.json)$' || [ ! -d node_modules ]; then
  say "Установка зависимостей (npm ci)"
  npm ci --no-audit --no-fund
fi

# --- 4. Схема БД ------------------------------------------------------------
if printf '%s\n' "$CHANGED" | grep -qE '^prisma/schema\.prisma$' || [ "$FORCE" = 1 ]; then
  say "Синхронизация схемы БД (npx prisma db push)"
  npx prisma db push
fi

# --- 5. Сборка --------------------------------------------------------------
say "Сборка приложения (npm run build)"
npm run build

# --- 6. Перезапуск pm2 ------------------------------------------------------
if command -v pm2 >/dev/null 2>&1; then
  if pm2 describe "$PM2_APP" >/dev/null 2>&1; then
    say "Перезапуск pm2: $PM2_APP"
    pm2 restart "$PM2_APP" --update-env
  else
    say "Запуск pm2 из ecosystem.config.cjs"
    pm2 start ecosystem.config.cjs
  fi
  pm2 save >/dev/null 2>&1 || true
  pm2 status "$PM2_APP" || true
else
  echo "pm2 не найден в PATH — перезапустите приложение вручную."
fi

say "Готово: $(git log --oneline -1)"
