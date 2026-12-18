# News Studio (`news.minds.io.vn`)

Nền tảng báo chí công nghệ & tài chính song ngữ (`vi` | `en`) vận hành trên **Next.js 16 + OpenNext Cloudflare Workers**, quản trị nội dung bằng **Sanity CMS** (`/studio`), tích hợp **AutoSEO** và **RSS Sentinel**.

## Kiến trúc tổng quan

- **Frontend & Edge Runtime (`frontend/`)**: Next.js 16 (App Router), `next-intl` (`vi`, `en`), Tailwind CSS v4, `@opennextjs/cloudflare` deploy lên Cloudflare Worker `news-studio`.
- **CMS & Biên tập (`/studio`)**: Sanity Studio nhúng trực tiếp với `structureTool()` và `aiWriterPlugin()`.
- **SEO / AEO / GEO**: Sitemap phân mảnh (`/sitemap.xml`, `/sitemap/0.xml`, `/sitemap/1.xml`), bản tin Markdown cho AI (`/sitemap.md`), JSON-LD `NewsArticle` + `BreadcrumbList` + `FAQPage`, và `robots.ts` đồng bộ với `middleware.ts`.
- **CI/CD (`.github/workflows/deploy.yml`)**: Tự động chạy `npm ci`, `npm run typecheck`, `npm test`, build OpenNext Worker và deploy Cloudflare Workers khi push lên `main`.

## Lệnh phát triển chính (`frontend/`)

```bash
cd frontend
npm ci
npm run dev          # Chạy local Next.js
npm run typecheck    # Kiểm tra TypeScript (tsc --noEmit)
npm test             # Chạy unit test (tsx --test src/lib/site.test.ts)
npm run build:worker # Build bundle Cloudflare Worker qua OpenNext
```

## Biến môi trường & Bảo mật

- Cấu hình secret tại `frontend/.env.local` (local, gitignored), **GitHub Repository Secrets**, và **Cloudflare Worker Secrets** (`SANITY_API_TOKEN`, `AUTOSEO_PARTNER_SECRET`, `CRON_SECRET`, `REVALIDATE_SECRET`, `GEMINI_API_KEY`).
- Tuyệt đối không commit secret thật vào mã nguồn hoặc tài liệu Markdown.
