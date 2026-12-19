# AI_MAP — News Studio (`news.minds.io.vn`)

Bản đồ mã nguồn chính thức (cập nhật sau Wave 1–6 — **95.0 / 100 Production Excellence**, commit `eaf12fc`) giúp Agent và lập trình viên định vị nhanh từng phân hệ.

## Cấu trúc thư mục chính

- `frontend/src/app/[locale]/(site)/`: Các tuyến trang công khai song ngữ (`[category]`, `[category]/[slug]/SingleArticleClient.tsx`, `about`, `contact`, `editorial-guidelines`, `privacy`, `terms`, `tag`).
- `frontend/src/app/studio/`: Sanity Studio CMS tích hợp sẵn.
- `frontend/src/app/api/`:
  - `health/` — Kiểm tra sức khỏe hệ thống (`/api/health` và `/health`).
  - `autoseo/` — Webhook nhận bài từ AutoSEO Central Hub (xác thực `AUTOSEO_PARTNER_SECRET`, tích hợp `mirrorImageToS3()`).
  - `cron/` — Endpoint tự động hóa `autoblog`.
  - `revalidate/` — Làm mới cache on-demand.
  - `draft/`, `disable-draft/` — Chế độ xem trước bản nháp Sanity.
  - `feed/` — Xuất RSS Feed XML (`/api/feed`).
  - `og/` — Sinh ảnh Open Graph động.
  - `search/`, `views/`, `sports/`, `studio-ai/` — Tìm kiếm, đếm lượt xem, dữ liệu thể thao & AI hỗ trợ viết bài.
- `frontend/src/app/sitemap.xml/`, `sitemap/[id]/`, `sitemap.md/`, `robots.ts`, `middleware.ts`: Sitemap XML/MD phân mảnh, kiểm soát bot (`Reflectionbot`, `Bytespider`, `PetalBot`, `Amazonbot`) và routing locale.
- `frontend/src/lib/`: `sanity.ts` (`markdownToBlocks`, `injectChartEmbedIfEligible`), `posts.ts` (`safeArticleThumbnail`), `image.ts`, `imgLoader.ts`, `s3-mirror.ts` (Web Crypto AWS4-HMAC-SHA256 MinIO S3), `sitemap-data.ts`, `site.ts`, kèm unit tests (`site.test.ts`, `s3-mirror.test.ts`).
- `frontend/src/components/ui/`: `Header.tsx`, `Footer.tsx`, `CommandPalette.tsx`, `MobileBottomNav.tsx`, `SearchProvider.tsx`, `ClientDecorations.tsx`, `PortableArticleBody.tsx`, `MarkdownBody.tsx`.
- `frontend/messages/`: Tệp bản dịch song ngữ `vi.json` và `en.json`.
- `frontend/next.config.mjs` & `open-next.config.ts`: Cấu hình Next.js, CSP headers và adapter OpenNext Cloudflare Workers.
- `frontend/scripts/`: `autoblog.ts` (tích hợp `mirrorImageToS3()`), `playwright-smoke.mjs` (E2E smoke 375px & 1440px sau deploy trên `ubuntu-24.04`).
- `scripts/`: Script bảo trì định kỳ (`daily-morning-audit.mjs`, `clean-sanity-articles.mjs`).

## Lưu ý vận hành

- Không sử dụng `rehype-raw` để render HTML thô từ nguồn ngoài; mọi nội dung Sanity đi qua Portable Text chuẩn.
- Sửa đổi giao diện phải đồng bộ khóa dịch trong cả `frontend/messages/vi.json` và `frontend/messages/en.json`.
