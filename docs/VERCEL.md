# Hosting on Vercel

Vercel hosts the **static site only** (HTML/CSS/JS, no build step). The Anthropic API key is **not** in Vercel: it lives only in the Cloudflare Suggest Worker (`worker/`, see AGENT.md). Vercel needs no environment variables.

## Current state (2026-11-29)

| | |
|---|---|
| Vercel project | `weather-prd-prototype`, in Preston's Vercel account (free Hobby plan) |
| Live URL | **https://weather-prd-prototype.vercel.app** (public: anyone with the link can open it) |
| Deployed from | `main` @ `82b2c21` (merge of PR #1) |
| Auto-deploy on push | **Not yet.** The project isn't connected to GitHub (see Step 1). Until then, ask Preston to redeploy `main` (his Claude can do it in one step). |
| Settings | Framework: none · Build command: none · Output: repo root |

## Step 1 — Ale, one time (~1 min): let Vercel see the repo

The repo is on Ale's GitHub account, so only Ale can give Vercel access to it.

1. Go to https://github.com/apps/vercel and click **Install** (or **Configure** if it's already installed).
2. Pick the **aleyu0** account.
3. Choose **Only select repositories**, select **weather**, and save. Vercel then can't see any of Ale's other repos.
4. Tell Preston. He (or his Claude) connects it: Vercel → `weather-prd-prototype` → **Settings → Git → Connect Git Repository** → `aleyu0/weather`.

After that:
- A push to `main` updates the live URL automatically.
- A push to any other branch gets its own **preview** URL, `https://weather-prd-prototype-git-<branch>-preston-jackson-s-projects.vercel.app`. Previews are private: you have to be logged in to Preston's Vercel account to open them.

If Vercel still refuses to connect (it can limit an install to the repo owner's own Vercel account), the fallback is for Ale to import the repo into his own free Vercel account at https://vercel.com/new. That gives a new live URL, so update the Worker allowlist in Step 2 to match.

## Step 2 — connect the site to the Suggest Worker

These finish the open items in AGENT.md:

1. In `worker/wrangler.jsonc`, replace `https://REPLACE-ME.vercel.app` in `ALLOWED_ORIGINS` with **`https://weather-prd-prototype.vercel.app`**.
2. From `worker/`, set the secret and deploy, following "Secret handling" in AGENT.md. (Only a person types the key, in their own terminal.)
3. Put the Worker's URL in `config.js` → `suggestUrl`, and add `<script src="config.js"></script>` to `index.html` before the script that calls the Worker.
4. Push to `main`. Vercel redeploys once Step 1 is done; otherwise ask Preston to redeploy.

Notes:
- **Preview URLs aren't in the allowlist**, so the Worker returns 403 there and the card should fall back to the rules-only version. Add a preview origin to `ALLOWED_ORIGINS` only if you need AI on a preview.
- Local testing stays as AGENT.md describes: serve over `http://localhost`, which the allowlist already permits. A `file://` page is always rejected.

## Who can see it

The live URL is **public**. AGENT.md's Sharing rule says not to publish this Apple Weather recreation publicly unless the team decides to, so agree on it together.

To make it private, go to Vercel → project → **Settings → Deployment Protection** → Vercel Authentication → **All Deployments**. Only Preston (logged in) can then open it, which means the professor can't either.

## Costs

- **Vercel Hobby:** free. It's for non-commercial use, which covers a class project.
- **Cloudflare Workers:** has a free tier.
- **Anthropic API:** the only paid part, billed per call. Set a monthly spend limit in the Anthropic Console before the demo.
