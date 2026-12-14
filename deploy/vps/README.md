# Running the app on our own VPS

The database (TiDB Cloud), files (R2), sign-in (Clerk) and email (Amazon SES) stay where they are.
Only the app itself moves off Railway. It listens on `127.0.0.1:3410`; Caddy serves it to the internet.

## First time

1. On the VPS:

       git clone -b dev https://github.com/career141-dev-team/Brevo_Clone.git /opt/brevo/app

2. Create `/opt/brevo/.env` (`chmod 600`) with every name in `.env.example`, using the values from
   **Railway > the service > Variables**.
   - `JWT_SECRET` must be Railway's value, or unsubscribe and click links in mail already sent stop working.
   - Leave `ENABLE_SENDER_SWEEP` out for now.
3. Start it: `sh /opt/brevo/app/deploy/vps/deploy.sh`
4. Add to `/etc/caddy/Caddyfile`, then `systemctl reload caddy`:

       email.career141.com {
           reverse_proxy 127.0.0.1:3410
       }

5. In Cloudflare, replace the `email` CNAME (to Railway) with an A record to the VPS, **DNS only**.
6. Check `https://email.career141.com/health`, sign in, and open one old unsubscribe link.

## Turning sending on

Until this step the app sends nothing by itself. Turning it on **resumes half-sent campaigns and sends
overdue scheduled ones within a minute**. So first open Campaigns and pause or delete anything that
should not go out. Then add `ENABLE_SENDER_SWEEP=on` to `/opt/brevo/.env` and run `deploy.sh` again.

## Later releases

Push to `dev`, then run `sh /opt/brevo/app/deploy/vps/deploy.sh` on the VPS. Nothing deploys by itself yet.

## After a week of running well

Delete the Railway service, so it can never start again and send a second copy of a campaign.
