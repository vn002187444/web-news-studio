---
name: web-news-sanity-ops
description: >-
  Operational runbook and quality gates for the Web News (news.minds.io.vn)
  Next.js + Sanity CMS repository. Use when auditing or migrating Sanity articles,
  modifying autoblog/AutoSEO pipelines, running tsc/git on Google Drive (G:\),
  or verifying article layout and SEO/AEO schemas.
---

# Web News Sanity & Pipeline Operations

## 1. Repository & Secret Identity
- **Repo**: `vn002187444/web-news-studio` (`g:\My Drive\Project\WEb news`)
- **Domain / Site**: `https://news.minds.io.vn` (`News Studio`, AutoSEO `site_mstudio_05`)
- **Secrets**: Uses a dedicated `AUTOSEO_PARTNER_SECRET` stored in Cloudflare Worker Secrets (`news-studio`), GitHub Repository Secrets, and `frontend/.env.local` (never commit plaintext values or share with `mstudio.minds.io.vn`).
- **Token Locations**: `SANITY_API_TOKEN` is stored in `frontend/.env.local` (gitignored), GitHub Repository Secrets, and Cloudflare Worker `news-studio` secrets.

## 2. Sanity Portable Text & Migration Workflow
1. **Structured Blocks Only**: Never store raw HTML/JSX (`<details>`, `<div>`, `className=`) or unparsed `**bold**` inside Sanity `block` text spans. Use `markdownToBlocks()` + `injectChartEmbedIfEligible()` in `frontend/src/lib/sanity.ts` to emit `keyTakeaways`, `faqItem`, `sourceAttribution`, `image`, and `chartEmbed`.
2. **Migration & Verification**:
   - Dry-run first: `node scripts/clean-sanity-articles.mjs` (must report `stillDirtyAfterTransform: 0`).
   - Apply: `node scripts/clean-sanity-articles.mjs --apply`.
   - Post-verify: Re-run `node scripts/clean-sanity-articles.mjs` and confirm `dirty: 0`.
3. **GROQ Tokenizer Pitfall**: Do NOT rely on `pt::text(body) match "*<div*"` or `"*<details*"` alone—GROQ strips `<` and matches `"divides"`, `"Dive"`, `"Division"`, `"details"`. Always verify with JS regex.

## 3. Content, SEO & AEO Quality Gates
- **Article URLs**: Always `/vi/${category}/${slug}` (never `/vi/${slug}`). Do not bulk-change `category` on already-indexed Sanity articles without 301 redirects.
- **Autoblog (`frontend/src/app/api/cron/autoblog/route.ts`)**:
  - Title `<= 65` chars, pure Markdown only, no out-of-context keyword/year stuffing.
  - Run `refineCategory()` so weather/disasters or diplomacy/politics do not land in `science` or `education`.
- **Rendering (`SingleArticleClient.tsx` / `page.tsx`)**: Emit `FAQPage` JSON-LD from `faqItem` blocks, display reading time, mobile share bar, and inline related card.

## 4. Google Drive (`G:\`) CLI Workarounds
- **TypeScript Check**: Run `cd frontend; node node_modules/typescript/bin/tsc --noEmit` (avoids `pnpm exec` `os error 1` symlink failure on `G:\`).
- **Git Sync**: If `git rebase origin/master` fails on `G:\` with false local-change errors on a clean tree, run `git rebase --abort` and `git merge --no-edit origin/master`.
