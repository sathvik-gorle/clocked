# clocked.

A shared stopwatch for focused work. Two people, one private workspace: each runs a timer only while actually working, and both see each other's clock, totals and trends live. On the web, and in the Mac menu bar.

[![Watch the 20-second launch video](docs/launch.jpg)](docs/launch.mp4)

**Live:** https://clocked-navy.vercel.app · **Video:** [docs/launch.mp4](docs/launch.mp4)

## Get it

### Use the web app
1. Open https://clocked-navy.vercel.app and create an account.
2. Create a workspace, or open the invite link your roommate sent you to join theirs.
3. Press **Space** to start and pause. On a phone, use your browser's *Add to Home Screen* to install it.

### Install the Mac menu bar app
Paste this into Terminal (Apple Silicon Mac, macOS 14 or later):

```bash
curl -fsSL https://raw.githubusercontent.com/sathvik-gorle/clocked/main/macos/install.sh | bash
```

It downloads the latest release, puts **Clocked.app** in Applications and opens it ([what the script does](macos/install.sh)). Then click the timer icon in the menu bar and sign in with the same email and password you use on the web. **⌃⌥Space** starts and pauses the timer from anywhere; popover → Settings has **Open at login**.

Why a command instead of a download: the app is not notarised by Apple, so macOS blocks a copy downloaded with a browser ("Apple could not verify…"). If you already downloaded **Clocked.zip** from the [releases page](../../releases/latest), drag the app into Applications and run this once, then open it:

```bash
xattr -dr com.apple.quarantine /Applications/Clocked.app
```

The release build talks to the hosted project above. To point it at your own Supabase project, build it yourself (see *Mac menu bar app* below).

Next.js (App Router) · TypeScript strict · Tailwind · Supabase (Postgres, Auth, Realtime) · installable PWA. Free to host for two people on Vercel + Supabase free tiers.

## Try it in two minutes (no accounts)

```bash
npm install
npm run dev
```

Open http://localhost:3000 and choose **Explore with sample data**. With no Supabase keys set, the app runs against a local store in your browser that enforces the same rules as the database. Open a second tab, go to Settings → *Use this tab as Riya*, and start her timer to watch the two tabs update each other.

## Deploy for real

### 1. Supabase

1. Create a free project at supabase.com.
2. **SQL Editor** → paste all of [`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql) → Run. It creates the tables, constraints, row-level security policies, stopwatch functions and realtime publication.
3. **Authentication → Sign In / Providers → Email**: keep email + password enabled. For a two-person app you can turn off *Confirm email* so sign-up is instant; if you leave it on, set **Authentication → URL Configuration → Site URL** to your deployed URL so the confirmation link returns to the app.
4. **Project Settings → API**: copy the *Project URL* and the *anon / publishable* key.

### 2. Vercel

1. Push this folder to a GitHub repository and import it in Vercel (framework preset: Next.js, no other settings).
2. Add two environment variables (see [`.env.example`](.env.example)):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
3. Deploy.

For local development against Supabase, put the same two values in `.env.local`.

### 3. First run

1. Open the deployed site, create an account, create the workspace (timezone defaults to America/New_York).
2. Overview shows an invite card → **Copy link** → send it to your roommate. They create an account from that link and land in the workspace.
3. Optional hardening once you are both in: **Authentication → Sign In / Providers → disable new user signups**, and Settings → *Regenerate* the invite code.

Free-tier note: Supabase pauses a free project after about a week with no activity. Daily use keeps it awake; if it ever pauses, un-pause it from the dashboard and nothing is lost.

## How the stopwatch stays correct

- A session is a row with a **start timestamp** and a nullable **end timestamp**, both written by the database clock. Nothing is ever incremented and nothing is written while a timer runs.
- The UI derives elapsed time from the start timestamp every second, corrected by the measured offset between the device clock and the database clock. Background tabs, sleep, refreshes and closing the browser cannot make it drift — on return it simply recomputes.
- **One exclusion constraint** (`sessions_no_overlap`) makes overlapping sessions for the same person impossible, which also means at most one running session — across tabs, devices and races.
- `start_session` / `stop_session` are **idempotent**: a double click, a retry or a second device gets the same row back.
- Sessions crossing midnight are split across the right local days; days are defined by the workspace timezone (DST-aware), never by UTC.
- A running timer survives closing the browser, so after a configurable length (default 3 h) the app asks whether you are still focusing and lets you end the session at the time you actually stopped. It never guesses.
- Offline: a running timer keeps displaying (from a small on-device copy of your recent data); start, pause and edits are refused with a clear message rather than queued, because reconciling offline starts against another device cannot be made reliable.

## Akasa integration

Optional. The Akasa Mac app can log completed sessions into clocked. and read your history through a small versioned API, using a token you create (and can revoke) in **Settings → Akasa**. Sessions logged in either app show up in both. Endpoints, auth flow and example JSON: [docs/akasa-api.md](docs/akasa-api.md).

## Notifications

Each person can turn on lock-screen notifications per device (Settings → Notifications). Whenever anyone in the workspace starts or stops a timer, from the web, a phone or the Mac app, every device that opted in gets a push: "Riya clocked in · Started at 9:14 pm · Study", "Riya clocked out · 1h 12m of Study", or "You clocked in / out" for your own sessions. Two switches per device choose between your roommate's sessions, your own, or both. Sessions you add by hand for the past never notify.

On iPhone (iOS 16.4 or later) push only works in the home-screen app: open the site in Safari, Share → *Add to Home Screen*, open clocked. from the home screen, then turn notifications on in Settings. Android, desktop Chrome, Edge, Firefox and Safari on the Mac work straight from the browser.

How it works: the browser's push subscription is stored in `push_subscriptions` (readable only by its owner). A trigger on `sessions` (migration `0003_push.sql`) posts each start/stop and the matching subscriptions to `/api/push` through `pg_net`; that route signs and sends the pushes with the VAPID key and removes subscriptions the push service reports as expired. A notification failure can never block starting or stopping a timer.

### Setting it up on your own deployment

1. Generate a VAPID key pair once: `npx web-push generate-vapid-keys`. Generate a webhook secret: `openssl rand -hex 32`.
2. Add four environment variables in Vercel (Production), then redeploy:
   - `NEXT_PUBLIC_VAPID_PUBLIC_KEY` — the public key
   - `VAPID_PRIVATE_KEY` — the private key (server only)
   - `VAPID_SUBJECT` — `mailto:you@example.com` or your site's `https://` URL (defaults to `https://clocked-navy.vercel.app`)
   - `PUSH_WEBHOOK_SECRET` — the secret from step 1
3. Run [`supabase/migrations/0003_push.sql`](supabase/migrations/0003_push.sql) in the SQL Editor (it enables `pg_net`).
4. Tell the database where to send events. In the SQL Editor, with your production URL and the same secret as `PUSH_WEBHOOK_SECRET`:

   ```sql
   insert into private.push_config (url, secret)
   values ('https://your-app.vercel.app/api/push', 'the-same-secret-as-PUSH_WEBHOOK_SECRET')
   on conflict (id) do update set url = excluded.url, secret = excluded.secret;
   ```

   Keep this out of the repository. Use the production domain: Vercel's deployment protection blocks preview URLs. Until this row exists the trigger does nothing.

To check delivery, look at `net._http_response` in Supabase (status of each call to `/api/push`) and the function logs in Vercel.

## Data model and permissions

| Table | Purpose |
| --- | --- |
| `workspaces` | name, shared timezone, shared weekly goal, semester start, invite code |
| `members` | who is in a workspace, role, display name, colour, personal goals, reminder length |
| `sessions` | timestamped focus sessions (`timer` or `manual`) |
| `daily_totals` | time with no timestamps — a total from an external stopwatch or CSV import |
| `push_subscriptions` | one row per device that turned notifications on; visible only to its owner |

Row Level Security: members can read everything in their workspace and write only their own sessions and totals. Workspace settings are admin-only; roles cannot be self-assigned; joining happens only through `join_workspace(code)`. Realtime respects the same policies. The anon key is safe to ship: without a signed-in member it can read nothing.

Untimed daily totals count toward totals, goals and streaks but are deliberately excluded from time-of-day and simultaneous-focus analysis, and a recorded zero is kept distinct from "no record".

## Keyboard

`Space` start/pause · `⌘K` / `Ctrl K` command palette · `N` add a session · `F` focus mode · `B` scoreboard · `R` weekly recap · `1`–`4` navigate · `Esc` leave focus mode or scoreboard.

## Routes

`/` Overview · `/analytics` · `/activity` · `/settings` · `/recap` weekly recap with PNG export · `/focus` minimal full-screen timer · `/scoreboard` ambient display for a spare monitor (keeps the screen awake).

## Scripts

```bash
npm run dev        # develop
npm test           # unit tests + database tests
npm run typecheck
npm run lint
npm run build
```

`npm test` runs these suites:

- `tests/core.test.ts` — timezone math (DST days, midnight splits), aggregation, exact interval overlap, streaks, comparisons, CSV.
- `tests/db.test.ts` — executes the real migration in an in-process Postgres (PGlite) and checks the overlap constraint, idempotent start/stop, the invite flow and every RLS rule.
- `tests/push-db.test.ts` — runs the notifications migration in PGlite with a stand-in for `pg_net` and checks when the trigger fires, who it targets, and the subscription permissions.
- `tests/push-message.test.ts`, `tests/push-route.test.ts` — notification wording, and the `/api/push` sender with the network mocked.

`tests/live/live.mjs` is a separate, manual check against a real Supabase project (`SUPABASE_SERVICE_KEY=… node tests/live/live.mjs setup`, then `cleanup`): it creates two throwaway users, runs 23 checks on the invite flow, RLS, idempotency, overlap and realtime, and deletes them again.

## Project layout

```
supabase/migrations/   schema, RLS, RPCs
src/lib/time.ts        timezone-aware calendar math, formatting
src/lib/analytics.ts   every statistic, as pure functions
src/lib/backend/       one interface; Supabase and local implementations
src/lib/clock.ts       the single shared ticking clock
src/components/        app state, timer, charts, dialogs, shell
src/app/               routes
public/sw.js           service worker: static app shell only, never API data; shows push notifications
src/app/api/push/      Web Push sender, called by the database
```

## Mac menu bar app

`macos/` holds a native menu bar companion (SwiftUI + AppKit, no dependencies) that talks to the same Supabase project, so a timer started on the web shows up in the menu bar and the other way round. It shows your live clock in the menu bar (`● 0:47:12`), and a popover with start/pause, today's goal, your roommates' live clocks and the week's totals. It also has a global shortcut (⌃⌥Space) and a "still focusing?" notification after your long-session length.

```bash
./macos/build.sh                    # → macos/build/Clocked.app (Command Line Tools are enough, no Xcode)
open macos/build/Clocked.app
./macos/test.sh                     # unit tests (Swift Testing)
```

`build.sh` copies `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` from `.env.local` (or the environment) into the app, plus `CLOCKED_WEB_URL` if set, so that "Open clocked" opens your deployed site. If they are missing, the app asks for them on first launch. Sign in with your web account. Signing up and creating or joining a workspace happen on the web. The sign-in token is stored in the macOS Keychain. Move the app to `/Applications` before you turn on **Open at login**. The app is ad-hoc signed, so the first time you open it, right-click it and choose **Open**.
