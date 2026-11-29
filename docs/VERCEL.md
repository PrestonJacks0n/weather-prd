# Hosting on Vercel

Vercel hosts the **static site only** (HTML/CSS/JS, no build step). The Anthropic API key is **not** in Vercel: it lives only in the Cloudflare Suggest Worker (`worker/`, see AGENT.md). Vercel needs no environment variables.

## Current state (2026-11-29)

| | |
|---|---|
| Repo (source of truth) | **`PrestonJacks0n/weather-prd`** (private). Moved here from `aleyu0/weather` with full history. |
| Vercel project | `weather-prd-prototype`, in Preston's Vercel account (free Hobby plan) |
| Live URL | **https://weather-prd-prototype.vercel.app** (public: anyone with the link can open it) |
| Auto-deploy | **On.** A push to `main` updates the live URL. A push to any other branch gets a private preview URL. |
| Settings | Framework: none · Build command: none · Output: repo root |

Preview URLs look like `https://weather-prd-prototype-git-<branch>-preston-jackson-s-projects.vercel.app`. You have to be logged in to Preston's Vercel account to open them.

## For Ale: switch your folder to the new repo (one time)

1. Accept the GitHub invite to `PrestonJacks0n/weather-prd` (check email or https://github.com/notifications).
2. In your project folder, run:
   ```sh
   git remote set-url origin https://github.com/PrestonJacks0n/weather-prd.git
   git fetch origin
   git status
   ```
   `git status` should say your branch is up to date with `origin/main`, or ahead if you have unpushed commits. Push as usual from then on. Anything you hadn't pushed yet goes to the new repo.
3. Archive the old repo so nobody pushes there by mistake: `aleyu0/weather` → **Settings → Archive this repository**.

If you pushed to `aleyu0/weather` after 11:24 on Nov 29, push those commits again to the new remote (step 2 covers this; `git push` sends whatever the new repo is missing).

## Connect the site to the Suggest Worker

These finish the open items in AGENT.md:

1. In `worker/wrangler.jsonc`, replace `https://REPLACE-ME.vercel.app` in `ALLOWED_ORIGINS` with **`https://weather-prd-prototype.vercel.app`**.
2. From `worker/`, set the secret and deploy, following "Secret handling" in AGENT.md. (Only a person types the key, in their own terminal.)
3. Put the Worker's URL in `config.js` → `suggestUrl`, and add `<script src="config.js"></script>` to `index.html` before the script that calls the Worker.
4. Push to `main`. Vercel redeploys automatically.

Notes:
- **Preview URLs aren't in the allowlist**, so the Worker returns 403 there and the card should fall back to the rules-only version. Add a preview origin to `ALLOWED_ORIGINS` only if you need AI on a preview.
- Local testing stays as AGENT.md describes: serve over `http://localhost`, which the allowlist already permits. A `file://` page is always rejected.

## Who can see it

The live URL is **public**. AGENT.md's Sharing rule says not to publish this Apple Weather recreation publicly unless the team decides to, so agree on it together. (The repo itself is private.)

To make the site private, go to Vercel → project → **Settings → Deployment Protection** → Vercel Authentication → **All Deployments**. Only Preston (logged in) can then open it, which means the professor can't either.

## Costs

- **Vercel Hobby:** free. It's for non-commercial use, which covers a class project. Private repos deploy fine on Hobby.
- **Cloudflare Workers:** has a free tier.
- **Anthropic API:** the only paid part, billed per call. Set a monthly spend limit in the Anthropic Console before the demo.
