# Deploying on a Hostinger VPS

Everything runs in Docker on one VPS:

| Container | What it does | Reachable from |
|---|---|---|
| `caddy` | HTTPS for your domain (free Let's Encrypt certificate, renewed automatically), forwards to the app | the internet (ports 80, 443) |
| `app` | the restaurant system: API, live updates, all screens | only through Caddy |
| `postgres` | PostgreSQL 17, all orders, menu, staff | only the server itself (`127.0.0.1:5433`) |
| `redis` | order timers and live-update messages | only inside Docker |

The files are in `deploy/`: `docker-compose.yml`, `Caddyfile`, `.env.example`, and the scripts `backup.sh`, `restore.sh`, `update.sh`, `pack.ps1`.

**You need:** a Hostinger **KVM 1 or KVM 2** VPS (KVM 2 recommended), a domain or subdomain (e.g. `order.myrestaurant.in`), and about 30 minutes. Shared / web hosting plans can't run this app.

---

## 1. Create the VPS

1. In hPanel buy a VPS, choose a location close to the restaurant (e.g. India).
2. Operating system: **Ubuntu 24.04 with Docker** (under *Applications*). Plain Ubuntu 24.04 also works; step 4 installs Docker.
3. Set a strong root password (or add your SSH key). Note the server's **IP address**.
4. hPanel → VPS → **Security → Firewall**: allow only **22 (SSH), 80 and 443**.

## 2. Point your domain at the VPS

In the DNS settings of your domain (hPanel → Domains → DNS / Nameservers, or wherever the domain is):

| Type | Name | Points to | TTL |
|---|---|---|---|
| A | `order` (or `@` for the main domain) | your VPS IP | 300 |

Wait until it resolves. Check from PowerShell on your PC:

```powershell
Resolve-DnsName order.myrestaurant.in
```

It must show your VPS IP before you start step 5, or the HTTPS certificate can't be issued.

## 3. Upload the project

On your PC, in PowerShell, make the upload file. It leaves out `node_modules`, local data and every `.env`:

```powershell
& "$env:USERPROFILE\OneDrive\Desktop\restaurant-management-system\deploy\pack.ps1"
```

Copy it to the server (replace the IP):

```powershell
scp "$env:USERPROFILE\OneDrive\Desktop\restaurant-management-system\rms-deploy.tgz" root@YOUR.VPS.IP:/opt/
```

Then log in to the server. Everything from here on runs **on the server**:

```powershell
ssh root@YOUR.VPS.IP
```

```sh
mkdir -p /opt/rms && tar -xzf /opt/rms-deploy.tgz -C /opt/rms && rm /opt/rms-deploy.tgz
cd /opt/rms/deploy && chmod +x *.sh
```

## 4. Docker (only if you chose plain Ubuntu)

```sh
docker --version || curl -fsSL https://get.docker.com | sh
```

## 5. Settings

```sh
cd /opt/rms/deploy
cp .env.example .env
for v in POSTGRES_PASSWORD JWT_SECRET QR_SECRET; do sed -i "s/^$v=.*/$v=$(openssl rand -hex 32)/" .env; done
nano .env          # set DOMAIN=order.myrestaurant.in  (no https://), save with Ctrl+O, Enter, Ctrl+X
chmod 600 .env
```

Keep a copy of `.env` somewhere safe (a password manager). `QR_SECRET` is what makes the printed table QR codes valid. If it's lost or changed, all QR codes must be printed again.

## 6. Start it

```sh
docker compose up -d --build
docker compose logs app
```

The first start creates the database, adds the 59-item demo menu and 8 staff (Manager, Chef, Waiter W1–W6), and **prints a random 6-digit PIN for each staff member, once**. Write them down now.

Open `https://order.myrestaurant.in`. The padlock should show; the first certificate can take up to a minute.

## 7. Make it yours

**Staff PINs.** Change any PIN (4–8 digits), or let it pick a random one:

```sh
docker compose exec app node server/src/set-pin.js --list
docker compose exec app node server/src/set-pin.js "Manager" 482913
docker compose exec app node server/src/set-pin.js "Waiter W1" random
```

After 5 wrong PINs a login is locked for 15 minutes, so PINs can't be guessed.

**Restaurant name and tax** (shown on the customer page and the bill):

```sh
docker compose exec postgres psql -U rms -d restaurant -c "UPDATE settings SET restaurant_name = 'Your Restaurant', tax_percent = 5"
```

**Menu.** Admin → Menu: edit prices, remove demo dishes, add your own. Tap the photo square next to a dish to give it your own photo (stored in the database, so the nightly backup includes it).

**QR codes.** Admin → QR codes → print all 17 and stick them on the tables. QR codes printed from your PC (`localhost`) don't work with the live site.

## 8. Nightly backups

```sh
crontab -e
```

Add this line (backups at 03:00, the last 14 days are kept in `/opt/rms/deploy/backups`):

```
0 3 * * * /opt/rms/deploy/backup.sh >> /opt/rms/deploy/backups/backup.log 2>&1
```

Test it once by hand: `./backup.sh`. Now and then, copy backups off the server to your PC:

```powershell
scp "root@YOUR.VPS.IP:/opt/rms/deploy/backups/*.sql.gz" "$env:USERPROFILE\Documents\"
```

To put a backup back (it first saves the current data as `before-restore-…`, then asks you to type YES):

```sh
./restore.sh backups/restaurant-2026-12-14-030000.sql.gz
```

Hostinger's weekly VPS snapshots (hPanel → VPS → Snapshots & Backups) are a good second safety net.

## 9. Look at the data with pgAdmin

The database isn't open to the internet; pgAdmin reaches it through SSH.

pgAdmin → Register → Server:

- **General → Name:** `Restaurant (live)`
- **Connection:** Host `127.0.0.1`, Port `5433`, Maintenance database `restaurant`, Username `rms`, Password = `POSTGRES_PASSWORD` from `/opt/rms/deploy/.env` (`cat /opt/rms/deploy/.env` on the server)
- **SSH Tunnel:** Use SSH tunneling **Yes**, Tunnel host = your VPS IP, Port `22`, Username `root`, Authentication = password (or your SSH key file)

Be careful editing live data in pgAdmin. Take a backup first.

## 10. Updating to a new version

On your PC: run `pack.ps1` and `scp` the file as in step 3. Then on the server:

```sh
tar -xzf /opt/rms-deploy.tgz -C /opt/rms && rm /opt/rms-deploy.tgz
cd /opt/rms/deploy && chmod +x *.sh && ./update.sh
```

`update.sh` takes a backup, rebuilds the app and restarts it (a few seconds offline). `deploy/.env`, the database and the backups are kept: the upload never contains them.

## 11. Optional: move your current local data to the server

Only if you want the orders, menu and staff from your PC instead of a fresh start. On your PC:

```powershell
docker exec rms-postgres sh -c "pg_dump -U rms -d restaurant --clean --if-exists | gzip > /tmp/restaurant-local.sql.gz"
docker cp rms-postgres:/tmp/restaurant-local.sql.gz "$env:USERPROFILE\restaurant-local.sql.gz"
scp "$env:USERPROFILE\restaurant-local.sql.gz" root@YOUR.VPS.IP:/opt/rms/deploy/backups/
```

On the server:

```sh
cd /opt/rms/deploy && ./restore.sh backups/restaurant-local.sql.gz
```

Your local staff still have the **demo PINs** (9999, 1111, 2001–2006). Change every one with `set-pin` straight away.

## Everyday commands (on the server, in `/opt/rms/deploy`)

| What | Command |
|---|---|
| Is everything running? | `docker compose ps` |
| App log (live) | `docker compose logs -f app` |
| HTTPS / certificate log | `docker compose logs caddy` |
| Restart the app | `docker compose restart app` |
| Stop everything | `docker compose down` (data is kept) |
| Start again | `docker compose up -d` |
| Database prompt | `docker compose exec postgres psql -U rms -d restaurant` |

## If something goes wrong

- **No padlock / certificate error:** the domain doesn't point at the VPS yet, or port 80/443 is closed in the Hostinger firewall. Check `docker compose logs caddy`, fix DNS or the firewall, then `docker compose restart caddy`.
- **`set DOMAIN in deploy/.env` error:** `.env` is missing or a value is empty (step 5).
- **Screens say "Reconnecting…":** check `docker compose ps`; every service should be `Up` (app, postgres and redis `healthy`).
- **Forgot the Manager PIN:** `docker compose exec app node server/src/set-pin.js "Manager" random`.
