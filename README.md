# Packing List — поставки из Китая

MVP-сервис учёта поставок : загрузка packing list из Excel, таблица коробок и товаров, доступ по ролям.

## Стек

- Next.js 15 (App Router) + TypeScript + Tailwind CSS
- Prisma + SQLite
- ExcelJS для разбора packing list

## Быстрый старт

```bash
npm install
npm run db:push
npm run dev
```

Откройте [http://localhost:3000](http://localhost:3000).

Первый вход: логин `admin`, пароль `admin` (или значение `ADMIN_PASSWORD` из `.env`).

Пункт **Пользователи** виден и доступен только администратору.

## Что уже есть

- Авторизация, роли admin / user
- Создание поставки
- для отображения изображений товаров создать в корне папку pictures и хранить в ней изображения товаров с кодом или артикулом в названии (любой формат изображения)
- Загрузка packing list (`.xlsx`) и таблица позиций
- Статус поставки («Черновик», «Пакинг-лист загружен», «Оприходовано») меняется вручную на странице поставки
- Колонка «Остаток шт» правится в таблице: задаёт фактически принятое количество, если приходуется некратно коробкам
- Журнал действий: кто создал поставку и кто загрузил файл
- Перемещения между складами и списания со склада (брак, бой, пересортица)

## Обновление на сервере

Каталог на сервере (`/var/www/rekov_sc/data/www/packing.rekova.ru`) — деплой-каталог:
**коммитить в нём нельзя**, изменения приходят только из GitHub (`origin/main`).

Один раз настроить, чтобы `git pull` никогда не спрашивал про merge/rebase:

```bash
cd /var/www/rekov_sc/data/www/packing.rekova.ru
git config pull.ff only
```

Дальше обновление — одной командой:

```bash
bash scripts/deploy.sh --check   # посмотреть, какие коммиты приедут (ничего не меняет)
bash scripts/deploy.sh           # обновить, пересобрать, перезапустить pm2
bash scripts/deploy.sh --force   # пересобрать и перезапустить без обновления кода
```

Скрипт сам делает `git fetch` + fast-forward, `npm ci` (если менялся `package*.json`),
`npx prisma db push` (если менялась `prisma/schema.prisma`), `npm run build` и
`pm2 restart packinglist`. Если история разошлась (на сервере появились свои коммиты) —
скрипт остановится и покажет, как безопасно встать на `origin/main`:

```bash
git branch backup-server-$(date +%F-%H%M)   # страховка
git reset --hard origin/main
```

То же самое вручную: `git pull --ff-only && npm ci && npx prisma db push && npm run build && pm2 restart packinglist --update-env`.

## Дальше по шагам

- Сопоставление названий поставщика с вашей учётной системой
- Загрузка файла остатков
- Перемещения со склада партнёра на свой склад
