# Web News Studio (`news.minds.io.vn`) — Workspace Protocol

> Quy chuẩn toàn cục (SDLC 6 bước, 6+1 UI/UX, Zero-Mock, MinPanel, Bảo mật, `pnpm` trên `G:\`) kế thừa từ `user_global`. File này chỉ giữ các quy tắc đặc thù của **Web News Studio** để luôn dưới ngưỡng `24 KB` và không bị cắt context.
>
> **Runbook chi tiết về Sanity Portable Text, GROQ verification, `autoblog`/`autoseo` & CLI trên `G:\`:** xem skill `.agents/skills/web-news-sanity-ops/SKILL.md`.

---

## 1. Nhận diện Repo & Tách biệt Secret (Repo Identity Guardrail)

- **Repository:** `vn002187444/web-news-studio` (`g:\My Drive\Project\WEb news`)
- **Domain / Worker:** `https://news.minds.io.vn` (`News Studio`, Cloudflare Worker `news-studio`, AutoSEO `site_mstudio_05`)
- **Secret riêng:** `AUTOSEO_PARTNER_SECRET` (lưu riêng cho `news-studio` trong Cloudflare Worker Secrets & GitHub Repository Secrets — TUYỆT ĐỐI KHÔNG commit giá trị thật vào repo và KHÔNG dùng chung với `mstudio.minds.io.vn`).
- **Vị trí `SANITY_API_TOKEN`:** `frontend/.env.local` (gitignored), GitHub Repository Secrets, và Cloudflare Worker `news-studio` secrets.

---

## 2. Phân vai Biệt đội Agent (Web News Specifics)

- **Antigravity Lead:** Kiến trúc, Type Contracts, phê duyệt cuối, tổng hợp **Báo cáo Sáng (07:00 AM VN)** từ tín hiệu Jules + phân tích Gemini.
- **OpenCode (`opencode-frontend`):** Toàn bộ Frontend/UI/UX (`frontend/src/`), đạt chuẩn Awwwards/Dribbble & WCAG 2.1 AA+.
- **Jules (`jules-cloud-worker`):** Bảo trì từ xa hàng ngày (D1 Log Archival > 30 ngày, đo latency Cloudflare Workers/Sanity/RSS, `clean-links`, thống kê 3 ngày gần nhất).
- **CommandCode (`commandcode-ops`):** Terminal QC/QA, chạy `node node_modules/typescript/bin/tsc --noEmit` trong `frontend/` (tránh `pnpm exec` `os error 1` trên `G:\`), kiểm định Sanity trước deploy.

---

## 3. Quy Trình Bảo Trì & Báo Cáo Buổi Sáng Tự Động (Daily Morning Routine)

Mỗi ngày lúc **00:00 UTC (07:00 AM VN)**:

```mermaid
flowchart TD
    CRON["GitHub Actions Cron: 00:00 UTC (07:00 AM VN)"] --> JULES["Jules Cloud Worker (Remote Maintenance)"]
    subgraph S1["Bảo Trì Nền (Jules Remote)"]
        JULES --> D1["1. D1 Log Archival (> 30 ngày)"]
        JULES --> CF["2. Kiểm tra Cloudflare Workers (/, /vi, /studio, /api/feed)"]
        JULES --> RSS["3. Kiểm định 9 nguồn RSS Sentinel"]
        JULES --> LNK["4. Quét Dead Links & Duplicate Check"]
        JULES --> ST3["5. Thống kê bài 3 ngày gần nhất (Sanity + MDX)"]
    end
    S1 --> LEAD["Antigravity Lead (Tổng Hợp & Phân Tích)"]
    subgraph S2["Báo Cáo Sáng"]
        LEAD --> AI["6. Gemini phân tích 10 từ khóa & Khung Giờ Vàng"]
        LEAD --> MD["7. Xuất frontend/reports/report-YYYY-MM-DD.md"]
        LEAD --> ISS["8. Mở GitHub Issue & tóm tắt cho User"]
    end
```

**Chốt kiểm soát:** HTTP 200 (< 500ms) trên tất cả endpoints; 9 nguồn RSS thông suốt; cảnh báo Content Starvation khi chuyên mục < 2 bài mới trong 3 ngày.

---

## 4. Quy Chuẩn Nội Dung, Sanity Portable Text & SEO/AEO

1. **Sanity-first & URL Canonical:**
   - URL bài viết chuẩn là `/vi/${category}/${slug}` (KHÔNG trả `/vi/${slug}`).
   - Không đổi hàng loạt `category` của bài cũ đã index trên Sanity khi chưa có 301 redirect.
2. **Structured Portable Text (Cấm Raw HTML/JSX):**
   - Mọi nội dung đẩy lên Sanity phải đi qua `markdownToBlocks()` + `injectChartEmbedIfEligible()` (`frontend/src/lib/sanity.ts`) để tạo block chuẩn (`keyTakeaways`, `faqItem`, `sourceAttribution`, `image`, `chartEmbed`) và parse `**bold**` / `*italic*` / `[link](url)`.
   - Cấm lưu raw `<details>`, `<div>`, `className=` trong text span.
   - Kiểm chứng sạch dữ liệu bằng `node scripts/clean-sanity-articles.mjs` (regex JS), KHÔNG dùng GROQ `match "*<div*"` đơn lẻ vì GROQ bỏ qua `<` và khớp nhầm `"divides"`, `"Dive"`, `"Division"`.
3. **Chất lượng `autoblog` & `autoseo`:**
   - Tiêu đề `<= 65` ký tự, từ khóa chính ở 45 ký tự đầu; cấm nhồi từ khóa/năm lệch ngữ cảnh; chạy `refineCategory()` chống gán nhầm tin bão lũ/ngoại giao vào `science`/`education`.
   - Trang bài viết (`page.tsx` + `SingleArticleClient.tsx`) luôn xuất `NewsArticle` + `BreadcrumbList` + `FAQPage` JSON-LD, hiển thị thời gian đọc, thanh Share Mobile và Inline Related Card.
