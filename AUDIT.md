# News Studio — Audit & Remediation Record (`news.minds.io.vn`)

> Bản tóm tắt chính thức lưu trong repo, đồng bộ với Google Doc `Audit.md` sau hoàn tất **Wave 1 → Wave 6**.

## 1. Tiến trình điểm Re-Audit

| Mốc kiểm toán | Điểm | Lỗi P0 / P1 / P2 | Ghi chú chính |
| :--- | :---: | :---: | :--- |
| Baseline ban đầu | **55.0–59.0 / 100** | Có P0, P1 | Lộ token cứng, `rehype-raw`, `/sitemap.xml` đứt stream, `og:image` 403 (`vnecdn.net`), thiếu CI/health |
| Sau Wave 4 | **74.0 / 100** | Đã gỡ P0/P2 | Dọn plaintext `AUTOSEO_PARTNER_SECRET`, đồng bộ i18n `vi\|en`, bỏ newsletter giả, dọn tệp rác |
| Sau Wave 5 (`8ec5235`) | **87.0 / 100** | **0 / 0 / 0** | Hết hotlink 403 (`safeArticleThumbnail` + `/api/og`), SEO song ngữ `/en` & `/vi`, 5 JSON-LD schemas |
| **Sau Wave 6 (`eaf12fc`)** | **95.0 / 100** | **0 / 0 / 0** | **Production Excellence** — Playwright E2E Smoke PASS (375px & 1440px trên `ubuntu-24.04`) + NAS MinIO S3 Mirror |

## 2. Tóm tắt các Wave đã triển khai

- **Wave 1 (`796d11d`) — P0 Security, XSS & Health**:
  - Xóa cứng Sanity token khỏi `scripts/daily-morning-audit.mjs` (fail-closed `process.env.SANITY_API_TOKEN`).
  - Khóa `/trigger-check` trong `deploy/cloudflare-worker/rss-sentinel.ts` bằng `POST` + `Bearer SENTINEL_SECRET` (ghi chú: Worker `rss-sentinel` chưa được deploy trên tài khoản Cloudflare; hệ thống dùng GitHub Actions `autoblog.yml`).
  - Gỡ `rehypeRaw` khỏi `MarkdownBody.tsx`, thêm `safeHref()` ở `PortableArticleBody.tsx`, siết CSP trong `next.config.mjs`.
  - Thêm `GET /api/health` + rewrite `/health`; nâng cấp `/api/views` dùng `after()`, `cf-connecting-ip`, giới hạn rate Map.
- **Wave 2 (`796d11d` + `73fb0e0`) — P1 Sitemap, Media, AI Fail-Closed & CI Gates**:
  - Phân mảnh sitemap bằng cặp route không xung đột `sitemap.xml/route.ts` (`<sitemapindex>`) + `sitemap/[id]/route.ts` (`<urlset>` 500 bài/lô) + `lib/sitemap-data.ts`.
  - Sửa `toSlug()` cắt theo ranh giới từ, cập nhật `site.test.ts`, thêm `resolveOgImageUrl()` fallback `/api/og`.
  - Bật Fail-Closed cho `api/cron/autoblog` và `scripts/autoblog.ts` (xóa `MOCK_KEY`, mặc định `gemini-2.5-flash`).
  - Thêm `typecheck` + `test` + concurrency group + smoke check `/api/health` vào `.github/workflows/deploy.yml`.
- **Wave 3 (`796d11d`) — Edge Perf & AEO/GEO**:
  - Thêm `frontend/public/_headers`, cấu hình `open-next.config.ts`, rút 9 thẻ `preconnect` xuống 3, chuyển GA4 sang `next/script` (`afterInteractive`), bổ sung `/sitemap.md`, chặn thêm `PetalBot|Amazonbot`, chống replay nonce 5 phút ở `/api/autoseo`.
- **Wave 4 (`2bc05ee`) — Secrets Cleanup, i18n & Repo Hygiene**:
  - Xóa plaintext `AUTOSEO_PARTNER_SECRET` khỏi `GEMINI.md` và `.agents/skills/web-news-sanity-ops/SKILL.md`.
  - Đồng bộ i18n `vi|en` (`Header.tsx`, `Footer.tsx`, `messages/*.json`), thay newsletter giả bằng khối RSS (`/api/feed`) + `/sitemap.md`.
  - Gỡ `rehype-raw` khỏi `package.json`, gỡ `HomepagePreloader`, bổ sung `README.md` & `AI_MAP.md`, dọn các tệp rác/lockfile/tsbuildinfo thừa.
- **Wave 5 (`8ec5235`) — Media 403 & Bilingual SEO Polish**:
  - Thêm `safeArticleThumbnail()` trong `posts.ts` (chặn hotlink `vnecdn.net`/`vnexpress.net` ngay từ tầng dữ liệu), chặn bọc trùng `/_next/image` cho `/api/og`.
  - Hoàn thiện `generateMetadata()` song ngữ (`vi`/`en`) + `openGraph.images` + `Organization`/`WebSite` `@graph` JSON-LD trong `[locale]/layout.tsx`.
- **Wave 6 (`eaf12fc`) — Post-Deploy Playwright E2E & NAS MinIO S3 Mirror**:
  - Thêm job `playwright-smoke` (run `50456443779`, `ubuntu-24.04`, cô lập `playwright@latest` ở `/tmp/pw-smoke`) kiểm tra Mobile 375x812 & Desktop 1440x900 trên `https://news.minds.io.vn` — **PASS (`1m03s`)**.
  - Thêm `frontend/src/lib/s3-mirror.ts` (Web Crypto AWS4-HMAC-SHA256) và tích hợp vào `autoblog.ts` + `/api/autoseo/[...action]`.
  - Đã xác thực container **`minio`** (`elestio/minio:latest`) trên NAS (`https://s3.minds.io.vn`, bucket `mstudio-media`) và cài đủ 5 secrets (`S3_ENDPOINT`, `S3_MEDIA_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`) trên cả GitHub Repository Secrets lẫn Cloudflare Worker `news-studio` Secrets.

## 3. Kiểm chứng Live (`https://news.minds.io.vn`)
- `GET /api/health` & `GET /health` → `200 OK`
- `GET /vi` & `GET /en` → `200 OK` (đầy đủ `og:image`, metadata song ngữ, `Organization` + `WebSite` `@graph` JSON-LD)
- `GET /sitemap.xml` (`630 B`), `/sitemap/0.xml`, `/sitemap/1.xml`, `/sitemap.md`, `/robots.txt` → `200 OK`
- Trang bài viết → `200 OK`, đủ 5 schema (`Organization`, `WebSite`, `NewsArticle`, `BreadcrumbList`, `FAQPage`), 0 lỗi markdown `**` thô.
- 4 route nhạy cảm (`POST /api/revalidate`, `GET /api/cron/autoblog`, `GET /api/draft`, `POST /api/studio-ai`) → `401 Unauthorized`.

## 4. Lưu ý vận hành tùy chọn (P3)
- Xoay vòng định kỳ `AUTOSEO_PARTNER_SECRET` (và đồng bộ với AutoSEO Central Hub `site_mstudio_05`).
- Cập nhật bản Google Doc `Audit.md` (`Audit.md.gdoc`) theo nội dung trên khi cần lưu trữ ngoài repo.
