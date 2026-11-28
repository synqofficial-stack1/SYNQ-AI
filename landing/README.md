# Synq waitlist

Static pre-launch page for Synq. It lives in this folder so it can be deployed as its own Vercel project. The Expo app at the repo root is a separate project; do not point that project's Root Directory here.

## Preview

```bash
node build.mjs
python3 -m http.server 4173 -d public
```

Every "Join the waitlist" link opens the Google Form in a new tab.

## Vercel project settings

Create a **new** project from this repo. In Project Settings:

| Setting | Value |
|---|---|
| Framework Preset | **Other** |
| Root Directory | **landing** |
| Install Command | *(empty — leave blank)* |
| Build Command | **node build.mjs** |
| Output Directory | **public** |

`vercel.json` in this folder already sets the framework to Other (`null`), skips install, runs `node build.mjs`, and publishes `public`. After you set Root Directory to `landing`, confirm the dashboard matches the table above.

The build copies the static files into `public/`. On Vercel it also rewrites the canonical URL and the Open Graph image to the deployment host (`VERCEL_PROJECT_PRODUCTION_URL`, or `VERCEL_URL` if that is unset). A local build leaves those URLs root-relative.
