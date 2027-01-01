# Deploy with GitHub + Vercel

1. On github.com, create a new private repository (for example `7agent-site`) and upload every file in this folder. `.env`, `node_modules` and `dist` stay out.
2. On vercel.com, click Add New → Project, pick that repository, and click Deploy. No settings are needed: Vercel runs `npm run build` and serves `dist`.
3. Your site is live at `your-project.vercel.app`. Each change you push to GitHub goes live by itself.
4. When you have a domain: Vercel → Project → Settings → Domains → add it, then Settings → Environment Variables → `SITE_URL` = `https://www.your-domain.com`, and redeploy.

Supabase and Resend are already connected: the Resend key lives only in Supabase Vault, never in this code.

# 7 Agent website

Two pages: `/` (the site) and `/book/` (the booking page). Static files, with Supabase storing what visitors send. No login and no cookies.

## Database and emails

The database for project `nbohiyrryihkbdykeuwo` is already set up with `supabase/setup.sql` and `supabase/email.sql`. Keep the files: run both again only if you move to a new project.

To switch the emails on, open **Vault** in Supabase (under Integrations) and add two secrets:

| Name | Value |
|---|---|
| `resend_key` | a Resend API key with "Sending access" |
| `notify_email` | the address that should get the emails |

Then run `select public.send_test_email();` in the SQL Editor.

Until your domain is verified in Resend, `notify_email` must be the address you signed up to Resend with. After verifying it, add a third secret, `notify_from`, like `7 Agent <hello@your-domain.com>`.

No email? Run `select status_code, content from net._http_response order by id desc limit 5;` to see Resend's answer.

New entries are also listed in the **Table Editor** under `bookings`, `messages` and `subscribers`.

To confirm a booking, reply to the client and set its `status` to `confirmed`. Setting it to `cancelled` frees the time.

## Put it online

1. Put this folder in a private GitHub repository.
2. In Netlify, Vercel or Cloudflare Pages, choose "Import from Git" and pick it.
   Netlify and Vercel read the build settings from this folder. In Cloudflare Pages, enter build command `npm run build` and output folder `dist`.
3. Add these environment variables in the host's dashboard:

| Name | Needed | Example |
|---|---|---|
| `SITE_URL` | yes | `https://www.7agent.com` |
| `NEXT_PUBLIC_SUPABASE_URL` | yes | in `.env.example` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | yes | in `.env.example` |
| `WHATSAPP` or `EMAIL` | optional backup | `923001234567` |
| `GA_ID` | optional | `G-XXXXXXXXXX` |
| `GOOGLE_SITE_VERIFICATION` | optional | code from Search Console |

4. Deploy, then connect your domain. All three hosts give free HTTPS.

To build on your own computer: copy `.env.example` to `.env`, fill it in, then `npm install` and `npm run build`. The result is in `dist/`.

## Google

- **Search Console:** add your site, choose "HTML tag", copy the code into `GOOGLE_SITE_VERIFICATION`, redeploy, press Verify. Then submit `sitemap.xml` under Sitemaps.
- **Analytics:** create a GA4 property and set `GA_ID`. It runs without cookies until consent is granted, so figures are partly estimated. For full figures, add a consent banner that calls `gtag('consent','update',{analytics_storage:'granted'})`.

## Changing the site

Edit `src/index.html` and rebuild. Working hours are in the line starting `const hours=`. If you change them, change `slot_is_open` in `supabase/setup.sql` too and run it again.

## Security

- Each page allows only its own scripts and styles (Content Security Policy). Other headers are in `vercel.json`, and the build copies them for Netlify and Cloudflare.
- Visitors can't read or change any table. They can only call four functions, which check every field, refuse taken or closed times, and limit how many requests one visitor can send.
- The Supabase URL and publishable key, `WHATSAPP`, `EMAIL` and `GA_ID` are visible to visitors by design. Never put a `sb_secret_` or `service_role` key here; the build refuses them. The Resend key lives only in Supabase's Vault.
- In Supabase, turn on two-step login for your account and keep Row Level Security on for every table.
- You now store people's names and contact details, so publish a privacy policy and delete old entries you don't need.
- Every few months run `npm audit`.
