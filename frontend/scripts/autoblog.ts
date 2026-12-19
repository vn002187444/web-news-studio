import Parser from 'rss-parser';
import { GoogleGenerativeAI } from '@google/generative-ai';
import fs from 'fs';
import path from 'path';
import { pushArticleToSanity, getSanityClient } from '../src/lib/sanity';
import { cleanContentLinks } from './clean-broken-links';
import { analyzeNewsWithWorkersAi, NewsAnalysisResult } from '../src/lib/cf-ai';
import { resolveSmartThumbnail } from '../src/lib/image-processor';
import { mirrorImageToS3 } from '../src/lib/s3-mirror';
import { dispatchArticleWebhooks } from '../src/lib/syndication';
import {
  isFallbackOnlyMode,
  fetchRecentlyActiveAutoSeoCategories,
} from './autoblog-standby-guard';
import dotenv from 'dotenv';
import { RSS_FEEDS } from '../src/data/rss-feeds';

// Load biến môi trường từ .env.local và .env
dotenv.config({ path: path.join(process.cwd(), '.env.local') });
dotenv.config();

const API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
if (!API_KEY) {
  console.error('[autoblog] Missing GEMINI_API_KEY. Refusing to generate mock articles (fail-closed).');
  process.exit(1);
}

const parser = new Parser({
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  },
  timeout: 10000
});
const genAI = new GoogleGenerativeAI(API_KEY);

// Kiểm tra tương đồng từ ngữ giữa 2 tiêu đề (chống bài trùng lặp tuyệt đối)
// threshold mặc định 0.50 cho so sánh chéo ngôn ngữ (tiêu đề gốc RSS vs tiêu đề đã viết lại);
// check cùng-vụ-việc sau khi AI viết lại dùng isSameStory (ngưỡng hiệu chỉnh từ dữ liệu thật).
function titleWordSet(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, '')
      .split(/\s+/)
      .filter((w) => w.length > 2)
  );
}

function isSimilarTitle(t1: string, t2: string, threshold = 0.50): boolean {
  if (!t1 || !t2) return false;
  const clean1 = t1.toLowerCase().trim();
  const clean2 = t2.toLowerCase().trim();
  if (clean1 === clean2) return true;

  const w1 = titleWordSet(t1);
  const w2 = titleWordSet(t2);
  if (w1.size === 0 || w2.size === 0) return false;

  let matches = 0;
  w1.forEach((w) => {
    if (w2.has(w)) matches++;
  });
  const similarity = matches / Math.min(w1.size, w2.size);
  return similarity >= threshold;
}

// Cùng 1 vụ việc? (cùng chuyên mục, sau khi AI viết lại)
// Điều kiện: tương đồng >= 0.30 VÀ >= 4 từ chung — hiệu chỉnh trên 127 bài thật:
// bắt được các cặp Skate / Starlink / Brazil / Quang Thắng / ASEAN Cup,
// chỉ sót các bài follow-up đổi hẳn góc nhìn (sẽ bắt bằng check thumbnail).
function isSameStory(titleA: string, titleB: string): boolean {
  const wA = titleWordSet(titleA);
  const wB = titleWordSet(titleB);
  if (wA.size === 0 || wB.size === 0) return false;
  let overlap = 0;
  wA.forEach((w) => {
    if (wB.has(w)) overlap++;
  });
  const similarity = overlap / Math.min(wA.size, wB.size);
  return similarity >= 0.30 && overlap >= 4;
}

// Thumbnail fallback theo chuyên mục (ảnh dùng chung) — KHÔNG dùng để fingerprint trùng bài.
const FALLBACK_THUMB_IDS = [
  'photo-1518770660439-4636190af475', // tech
  'photo-1611974789855-9c2a0a7236a3', // finance
  'photo-1461896836934-ffe607ba8211', // sports
  'photo-1506126613408-eca07ce68773', // lifestyle
  'photo-1552820728-8b83bb6b773f', // game
  'photo-1598899134739-24c46f58b8c0', // entertainment
  'photo-1523050854058-8df90110c9f1', // education
  'photo-1532094349884-543bc11b234d', // science
  'photo-1639762681485-074b7f938ba0', // blockchain
  'photo-1451187580459-43490279c0fa', // world
];

function isFingerprintableThumb(url: string): boolean {
  if (!url) return false;
  return !FALLBACK_THUMB_IDS.some((id) => url.includes(id));
}

function toSlug(s: string) {
  const full = s
    .toLowerCase()
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '');
  if (full.length <= 80) return full;
  const sliced = full.slice(0, 80);
  const lastDash = sliced.lastIndexOf('-');
  return (lastDash >= 40 ? sliced.slice(0, lastDash) : sliced).replace(/-+$/g, '');
}

function yamlEscape(s: string) {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');
}

const POSTS_DIR = path.join(process.cwd(), 'src/data/posts');

async function rewriteArticle(title: string, content: string, category: string, candidateSlugs: string[] = [], keyFacts?: string[], angle?: string, targetKeywords?: string[]) {
  if (!API_KEY) {
    throw new Error('GEMINI_API_KEY is required (fail-closed)');
  }

  try {
    const candidateModels = Array.from(new Set([
      GEMINI_MODEL,
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite'
    ].filter(Boolean)));
    const candidateLinksText = candidateSlugs.length > 0 ? candidateSlugs.map(s => `- /vi/${category}/${s}`).join('\n') : `- /vi/${category}`;
    const factsBlock = keyFacts && keyFacts.length > 0 ? ('\n       Dữ kiện cốt lõi (Fact Anchors): ' + keyFacts.join('; ') + (angle ? '\n       Góc nhìn phân tích: ' + angle : '')) : '';
    const keywordsBlock = targetKeywords && targetKeywords.length > 0 ? ('\n       Từ khóa trọng tâm AEO/GEO cần tối ưu: ' + targetKeywords.join(', ')) : '';
    const prompt = `
      You are an elite Vietnamese Journalist and SEO/GEO/AEO Expert.
      Rewrite the following article to be 100% unique (avoid plagiarism).

      Original Title: ${title}
      Original Content (Snippet/HTML): ${content}${factsBlock}${keywordsBlock}

      REQUIREMENTS (bắt buộc đủ cấu trúc gửi Sanity):
      1. MUST output the article in VIETNAMESE language, regardless of the source language.
      2. Create a catchy, click-worthy Title in Vietnamese (60-75 chars for SEO).
      3. Generate an SEO-friendly URL slug in English or unaccented Vietnamese (kebab-case).
      4. Write a 1-2 sentence excerpt/meta description in Vietnamese (≤200 chars).
      5. "tags": 3-5 tag ngắn gọn.
      6. "takeaways": 3-5 điểm chính ngắn (AEO).
      7. "faq": 3 cặp {"q","a"} hỏi-đáp trực diện (Google AI Overviews).
      8. "sourceName": Tên nguồn báo gốc (ví dụ: VnExpress, TechCrunch, Bloomberg).
      9. "sourceUrl": URL của bài viết gốc (hoặc rỗng nếu không rõ).
      10. Format the "content" in Markdown (.mdx), 800-1500 từ, BẮT BUỘC theo thứ tự:
         - Dòng đầu tiên của content PHẢI là: ## Những điểm chính (Key Takeaways)
           tiếp theo là bullet list copy NGUYÊN VĂN từng phần tử của trường "takeaways".
         - Thân bài ## / ###: Nếu chèn liên kết nội bộ, CHỈ ĐƯỢC dùng các đường dẫn có thật sau:
${candidateLinksText}
           TUYỆT ĐỐI KHÔNG tự bịa đặt slug giả định. Nếu không có slug phù hợp, chỉ liên kết về trang chuyên mục [Tên chuyên mục](/vi/${category}) hoặc KHÔNG tạo link.
         - Mục "## Câu hỏi thường gặp (FAQ)" từ faq. Bắt buộc format mỗi câu hỏi/đáp dưới dạng HTML semantic Accordion như sau:
           <details class="group rounded-xl border border-gray-200 bg-gray-50/50 p-4 mb-4">
             <summary class="flex cursor-pointer items-center justify-between font-medium text-gray-900">
               <div class="flex items-center gap-2"><span class="flex h-6 w-6 items-center justify-center rounded-full bg-red-100 text-xs font-bold text-red-600">Q</span>{câu hỏi}</div>
             </summary>
             <div class="mt-4 flex gap-2 border-t border-gray-100 pt-4 text-gray-600">
               <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-green-100 text-xs font-bold text-green-600">A</span>
               <p>{câu trả lời}</p>
             </div>
           </details>
         - Ghi rõ nguồn gốc tin ở cuối bài bằng Attribution & Disclaimer Box HTML sau:
           <div class="mt-8 flex items-center justify-between rounded-xl border border-gray-200 bg-gray-50 p-4">
             <div class="flex items-center gap-3">
               <span class="text-2xl">📰</span>
               <div><p className="text-sm font-medium text-gray-900">Nguồn tin gốc: {sourceName}</p></div>
             </div>
             <a href="{sourceUrl}" target="_blank" rel="nofollow noopener" className="text-sm font-medium text-red-600 hover:underline">Xem bài gốc ↗</a>
           </div>
           <div class="mt-4 rounded-xl border border-amber-200/60 bg-amber-50/50 p-4 text-sm text-amber-900/80">
             <div class="flex items-start gap-3">
               <span class="text-xl">🛡️</span>
               <p><strong>Lưu ý biên tập:</strong> Bài viết được tổng hợp và biên dịch tự động. Độc giả vui lòng tự kiểm chứng nội dung.</p>
             </div>
           </div>
      11. Do not hallucinate facts. Maintain the original core news.

      Output the result STRICTLY as a JSON object with this schema:
      {
        "title": "String",
        "slug": "String",
        "excerpt": "String",
        "tags": ["String"],
        "takeaways": ["String"],
        "faq": [{"q": "String", "a": "String"}],
        "sourceName": "String",
        "sourceUrl": "String",
        "content": "String (Markdown format)"
      }
    `;

    let sawOverload = false;
    for (const modelName of candidateModels) {
      const model = genAI.getGenerativeModel({ model: modelName });
      let retries = 2;
      let delay = 2000;
      while (retries >= 0) {
        try {
          const result = await model.generateContent(prompt);
          const responseText = result.response.text();
          const cleanJson = responseText.replace(/```json/g, '').replace(/```/g, '').trim();
          return JSON.parse(cleanJson);
        } catch (err: any) {
          if (err?.status === 503 || err?.status === 429) {
            sawOverload = true;
          }
          if (retries > 0 && (err?.status === 503 || err?.status === 429)) {
            console.warn(`⏳ Gemini (${modelName}) quá tải (${err.status}), thử lại sau ${delay / 1000}s... (còn ${retries} lần)`);
            await sleep(delay);
            delay *= 2;
            retries--;
          } else {
            console.warn(`⚠️ Model ${modelName} thất bại (${err?.status || err?.message || 'unknown'}), chuyển model dự phòng...`);
            break;
          }
        }
      }
    }

    // Không xuất bản bài stub [Auto-Generated] lên production khi tất cả model AI thất bại
    console.warn(`⏭️ Tất cả Gemini models thất bại cho "${title}". Bỏ qua xuất bản để tránh tạo bài stub.`);
    return { __skipPublish: true, __geminiOverloaded: sawOverload };
  } catch (error) {
    console.error('Error in rewriteArticle:', error);
    return null;
  }
}

// Hàm Sleep để tránh Rate Limit API & Quá tải CPU
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const LOCK_FILE = path.join(process.cwd(), 'autoblog.lock');

async function runAutoblogger() {
  // CƠ CHẾ CHỐNG QUÁ TẢI 1: Kiểm tra Lock File
  if (fs.existsSync(LOCK_FILE)) {
    console.warn('⚠️ CẢNH BÁO: Tiến trình Autoblog trước đó vẫn đang chạy (Tồn tại file autoblog.lock). Hủy bỏ lượt chạy này để tránh nghẽn Server.');
    process.exit(1);
  }

  // Khởi tạo Lock File
  fs.writeFileSync(LOCK_FILE, 'RUNNING', 'utf8');
  console.log('🤖 AI Autoblogger Started... (Lock file created)');

  let articlesProcessed = 0;
  const MAX_ARTICLES_PER_RUN = 20;
  const MAX_RUN_MS = 5 * 60 * 1000; // Giới hạn 5 phút để không chạm timeout CI (10m) và vẫn kịp clean-links/sync-posts/push
  const runStartMs = Date.now();
  let consecutiveOverloads = 0;

  // 1. Phân tích Khung Giờ Vàng hiện tại (Giờ VN UTC+7) & Đề xuất AI Insights
  const now = new Date();
  const vnHour = (now.getUTCHours() + 7) % 24;
  let preferredCategories: string[] = [];

  // Tự động tải từ khóa & khung giờ từ Daily Insights AI (nếu có)
  const insightsPath = path.join(process.cwd(), 'src/data/daily-insights.json');
  let dailyKeywords: Record<string, string[]> = {};
  if (fs.existsSync(insightsPath)) {
    try {
      const insights = JSON.parse(fs.readFileSync(insightsPath, 'utf8'));
      if (insights.goldenHours) {
        if (vnHour >= 6 && vnHour < 10 && insights.goldenHours.morning) {
          preferredCategories = insights.goldenHours.morning.categories || [];
        } else if (vnHour >= 11 && vnHour < 15 && insights.goldenHours.lunch) {
          preferredCategories = insights.goldenHours.lunch.categories || [];
        } else if (vnHour >= 16 && vnHour < 20 && insights.goldenHours.afternoon) {
          preferredCategories = insights.goldenHours.afternoon.categories || [];
        } else if (insights.goldenHours.evening) {
          preferredCategories = insights.goldenHours.evening.categories || [];
        }
      }
      if (insights.keywords) {
        Object.keys(insights.keywords).forEach((cat) => {
          dailyKeywords[cat] = insights.keywords[cat].map((k: any) => typeof k === 'string' ? k : k.keyword);
        });
      }
      console.log('💡 [AI Insights] Đã nạp từ khóa & khung giờ vàng cho ' + Object.keys(dailyKeywords).length + ' chuyên mục.');
    } catch {}
  }

  if (preferredCategories.length === 0) {
    if (vnHour >= 6 && vnHour < 10) {
      preferredCategories = ['finance', 'tech', 'education', 'science', 'world'];
    } else if (vnHour >= 11 && vnHour < 15) {
      preferredCategories = ['tech', 'lifestyle', 'game', 'education'];
    } else if (vnHour >= 16 && vnHour < 20) {
      preferredCategories = ['entertainment', 'sports', 'lifestyle', 'science'];
    } else {
      preferredCategories = ['game', 'tech', 'science', 'blockchain', 'education'];
    }
  }
  // 2. Phân tích độ đói bài từ posts-manifest.json
  const catCount: Record<string, number> = {};
  const manifestPath = path.join(process.cwd(), 'src/data/posts-manifest.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const posts = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      posts.forEach((p: any) => {
        const cat = p.meta?.category;
        if (cat) catCount[cat] = (catCount[cat] || 0) + 1;
      });
    } catch {}
  }

  // 3. Thu thập dữ liệu các bài đã đăng để CHỐNG TRÙNG LẶP TUYỆT ĐỐI (từ Manifest + Sanity + MDX)
  const publishedTitles: string[] = [];
  const publishedSlugs = new Set<string>();
  const publishedSlugsByCat: Record<string, string[]> = {};
  const trackSlug = (cat?: string, slug?: string) => {
    const c = (cat || "").toLowerCase();
    if (slug && c) {
      if (!publishedSlugsByCat[c]) publishedSlugsByCat[c] = [];
      if (!publishedSlugsByCat[c].includes(slug)) publishedSlugsByCat[c].push(slug);
    }
  };
  // Tiêu đề + thumbnail theo từng chuyên mục → check cùng-vụ-việc sau khi AI viết lại (ngưỡng 0.35)
  const publishedTitlesByCat: Record<string, string[]> = {};
  const publishedThumbs = new Set<string>();
  const trackPublished = (cat: string, title: string, thumb?: string) => {
    const c = (cat || '').toLowerCase();
    if (title) {
      publishedTitles.push(title);
      if (c) {
        if (!publishedTitlesByCat[c]) publishedTitlesByCat[c] = [];
        publishedTitlesByCat[c].push(title);
      }
    }
    if (thumb && isFingerprintableThumb(thumb)) publishedThumbs.add(thumb);
  };

  if (fs.existsSync(manifestPath)) {
    try {
      const posts = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      posts.forEach((p: any) => {
        if (p.slug) { publishedSlugs.add(p.slug); trackSlug(p.meta?.category, p.slug); }
        if (p.meta?.slug) { publishedSlugs.add(p.meta.slug); trackSlug(p.meta?.category, p.meta.slug); }
        trackPublished(p.meta?.category, p.meta?.title, p.meta?.thumbnail);
      });
    } catch {}
  }

  // Quét thêm Sanity CMS
  try {
    const sanity = getSanityClient(false);
    if (sanity) {
      const sanityArticles: any[] = await sanity.fetch(`*[_type == "article"] { "slug": slug.current, title, category, thumbnail }`);
      sanityArticles.forEach((a) => {
        if (a.slug) { publishedSlugs.add(a.slug); trackSlug(a.category, a.slug); }
        trackPublished(a.category, a.title, a.thumbnail);
      });
    }
  } catch {}

  // STANDBY GAP-FILLER GUARD (Wave 3):
  // AutoSEO là pipeline chính. Nếu trong cửa sổ gap (mặc định 18h) đã có bài AutoSEO
  // mới trong một chuyên mục, RSS autoblog đứng sang một bên cho chuyên mục đó.
  // Đặt WEBNEWS_AUTOBLOG_FALLBACK_ONLY=false để chạy lại chế độ chính thống legacy.
  const autoSeoActiveCats = new Set<string>();
  if (isFallbackOnlyMode()) {
    try {
      const guardClient = getSanityClient(false);
      if (guardClient) {
        const feedCats = Array.from(new Set(RSS_FEEDS.map((f) => f.category)));
        const active = await fetchRecentlyActiveAutoSeoCategories(guardClient, feedCats);
        active.forEach((c) => autoSeoActiveCats.add(c));
        if (autoSeoActiveCats.size > 0) {
          console.log(`🛡️ [Standby Guard] AutoSEO đang hoạt động trong ${autoSeoActiveCats.size} chuyên mục (18h): ${Array.from(autoSeoActiveCats).join(', ')} — RSS sẽ bỏ qua các mục này.`);
        } else {
          console.log('🛡️ [Standby Guard] Không có chuyên mục nào có AutoSEO mới — RSS chạy ở chế độ lấp khoảng trống.');
        }
      }
    } catch (guardErr) {
      console.warn('[Standby Guard] Không khởi tạo được guard, tiếp tục chạy RSS:', guardErr);
    }
  } else {
    console.log('🛡️ [Standby Guard] WEBNEWS_AUTOBLOG_FALLBACK_ONLY=false → chế độ legacy primary, không chặn chuyên mục.');
  }

  // Quét thêm thư mục local posts
  if (fs.existsSync(POSTS_DIR)) {
    try {
      const files = fs.readdirSync(POSTS_DIR).filter(f => f.endsWith('.mdx'));
      files.forEach(f => { const s = f.replace(/\.mdx$/, ''); publishedSlugs.add(s); });
    } catch {}
  }

  console.log(`📚 Đã nạp ${publishedSlugs.size} slugs & ${publishedTitles.length} tiêu đề & ${publishedThumbs.size} thumbnails đã xuất bản để đối chiếu chống trùng.`);

  // 4. Điều phối thông minh: Ưu tiên mục thiếu bài (< 3 bài) -> Khung giờ vàng
  const sortedFeeds = [...RSS_FEEDS].sort((a, b) => {
    const countA = catCount[a.category] || 0;
    const countB = catCount[b.category] || 0;
    if (countA !== countB) return countA - countB;
    const pA = preferredCategories.includes(a.category) ? 1 : 0;
    const pB = preferredCategories.includes(b.category) ? 1 : 0;
    return pB - pA;
  });

  // CÂN BẰNG CHUYÊN MỤC: tối đa 2 bài/mục/lượt (tech có 5 feeds nên trước đây lấn át),
  // chạy 2 pha — pha 1 chỉ các mục dưới trung bình, pha 2 lấp chỗ còn lại.
  const MAX_PER_CAT_PER_RUN = 2;
  const perCatPublished: Record<string, number> = {};
  const totalKnown = Object.values(catCount).reduce((s, n) => s + n, 0);
  const avgCount = totalKnown > 0 ? totalKnown / 10 : 0;
  const phase1 = sortedFeeds.filter((f) => (catCount[f.category] || 0) < avgCount);
  const phase2 = sortedFeeds.filter((f) => (catCount[f.category] || 0) >= avgCount);
  const orderedFeeds = [...phase1, ...phase2];
  console.log(`⚖️ Cân bằng: trung bình ${avgCount.toFixed(1)} bài/mục, pha 1 có ${phase1.length} feeds (mục đói), cap ${MAX_PER_CAT_PER_RUN} bài/mục/lượt.`);

  try {
    for (const feed of orderedFeeds) {
      if (Date.now() - runStartMs >= MAX_RUN_MS) {
        console.log(`⏱️ Đạt ngân sách thời gian (${Math.round(MAX_RUN_MS / 1000)}s). Kết thúc sớm để đồng bộ manifest và commit an toàn.`);
        break;
      }
      if (consecutiveOverloads >= 3) {
        console.warn('🛑 Gemini API quá tải 3 bài liên tiếp (503/429). Dừng sớm để tránh lãng phí CI runner.');
        break;
      }
      if (articlesProcessed >= MAX_ARTICLES_PER_RUN) {
        console.log(`🛑 Đạt giới hạn an toàn tối đa (${MAX_ARTICLES_PER_RUN} bài/lượt). Tạm dừng để nhường tài nguyên hệ thống.`);
        break;
      }
      if ((perCatPublished[feed.category] || 0) >= MAX_PER_CAT_PER_RUN) {
        console.log(`⏩ [Cân bằng] Mục ${feed.category} đã đủ ${MAX_PER_CAT_PER_RUN} bài lượt này, nhường cho mục khác.`);
        continue;
      }
      if (autoSeoActiveCats.has(feed.category)) {
        console.log(`🛡️ [Standby Guard] Bỏ qua feed ${feed.category} — AutoSEO đã xuất bản trong cửa sổ gap gần đây.`);
        continue;
      }

      console.log(`📡 Fetching RSS: ${feed.url}`);
      try {
        let feedData: any;
        try {
          feedData = await parser.parseURL(feed.url);
        } catch {
          let res = await fetch(feed.url, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
              'Accept': 'application/rss+xml, application/xml, text/xml, */*'
            },
            signal: AbortSignal.timeout(8000)
          }).catch(() => null);

          let xml = res && res.ok ? await res.text() : '';

          if (!xml || xml.length === 0 || res?.status === 202) {
            const bareRes = await fetch(feed.url, { signal: AbortSignal.timeout(8000) }).catch(() => null);
            if (bareRes && bareRes.ok) {
              xml = await bareRes.text();
            }
          }

          if (!xml || xml.length === 0) throw new Error(res ? `HTTP ${res.status}` : 'Không thể nạp RSS');
          feedData = await parser.parseString(xml);
        }

        // Duyệt 5 tin mới nhất, lấy tin đầu tiên chưa đăng (kiểm tra chống trùng theo cả slug và nội dung tiêu đề)
        let latestItem: any = null;
        for (const candidate of (feedData.items || []).slice(0, 5)) {
          if (!candidate?.title) continue;
          const candidateTitle = candidate.title.trim();
          const candidateSlug = toSlug(candidateTitle);

          // 1. Kiểm tra slug đã tồn tại
          if (publishedSlugs.has(candidateSlug)) {
            console.log(`⏩ [Chống trùng] Đã có slug tương tự: ${candidateSlug}`);
            continue;
          }

          // 2. Kiểm tra tương đồng tiêu đề (>= 50% từ ngữ) với mọi bài đã xuất bản
          const isDup = publishedTitles.some((t) => isSimilarTitle(t, candidateTitle));
          if (isDup) {
            console.log(`⏩ [Chống trùng] Đã có bài nội dung tương tự: "${candidateTitle.slice(0, 60)}"`);
            continue;
          }

          latestItem = candidate;
          break;
        }
        if (!latestItem) {
          console.log(`⏩ [Chống trùng] Tất cả tin mới nhất của ${feed.category} đều đã được xuất bản trước đó, bỏ qua feed.`);
          continue;
        }

        console.log(`📰 Found article: ${latestItem.title}`);
        
        // Bóc tách hình ảnh từ RSS & phân bổ qua Image Pipeline
        let rawThumbUrl: string | undefined = undefined;
        const anyItem = latestItem as any;
        const mediaContent = anyItem['media:content']?.url || anyItem['media:content']?.$?.url;
        const mediaThumb = anyItem['media:thumbnail']?.url || anyItem['media:thumbnail']?.$?.url;
        if (latestItem.enclosure && latestItem.enclosure.url) {
          rawThumbUrl = latestItem.enclosure.url;
        } else if (mediaContent) {
          rawThumbUrl = mediaContent;
        } else if (mediaThumb) {
          rawThumbUrl = mediaThumb;
        } else {
          const htmlSrc = `${latestItem.content || ''} ${latestItem['content:encoded'] || ''} ${latestItem.summary || ''}`;
          const imgMatch = htmlSrc.match(/<img[^>]+src=["']([^"'\s>]+)["']/i);
          if (imgMatch && imgMatch[1]) {
            rawThumbUrl = imgMatch[1];
          }
        }

        if (rawThumbUrl) {
          rawThumbUrl = rawThumbUrl.replace(/&#0*38;/gi, '&').replace(/&amp;/gi, '&').trim();
        }

        // Tối ưu hóa & phân bổ ảnh thumbnail thông minh (đa dạng hóa, chống trùng ảnh liên tiếp)
        const candidateSlug = toSlug(latestItem.title);
        const resolvedImage = resolveSmartThumbnail(rawThumbUrl, feed.category, candidateSlug, latestItem.title);
        const extractedThumbnail = await mirrorImageToS3(resolvedImage.url);

        // Giai đoạn 1: Thẩm định giá trị tin tức & Trích xuất dữ kiện qua Cloudflare Workers AI
        console.log('🔍 [Stage 1] Analyzing news quality & facts with Workers AI...');
        const snippet = (latestItem.content || latestItem.contentSnippet || '').slice(0, 300);
        const analysis = await analyzeNewsWithWorkersAi(latestItem.title!, snippet, feed.category);

        if (!analysis.isWorthy || analysis.score < 7.0) {
          console.log(`⏩ [Workers AI Filter] Bài viết không đạt chuẩn chất lượng (Score: ${analysis.score}/10). Bỏ qua.`);
          continue;
        }

        // Giai đoạn 2: Viết bài chi tiết với Gemini AI (GEO/AEO) neo theo Fact của Stage 1
        console.log(`✨ [Stage 2] Rewriting and Optimizing with Gemini AI (GEO/AEO) [Score: ${analysis.score}/10, Facts: ${analysis.keyFacts.length}]...`);
        const catSlugs = (publishedSlugsByCat[feed.category] || []).slice(-5);
        const targetKeywords = dailyKeywords[feed.category] || [];
        const rewritten = await rewriteArticle(latestItem.title!, latestItem.content || latestItem.contentSnippet || '', feed.category, catSlugs, analysis.keyFacts, analysis.angle, targetKeywords);

        if ((rewritten as any)?.__geminiOverloaded) {
          consecutiveOverloads++;
        } else {
          consecutiveOverloads = 0;
        }

        if (!rewritten || (rewritten as any).__skipPublish) continue;
        if (!rewritten.title || !rewritten.slug || !rewritten.content) {
          console.error('❌ AI trả thiếu trường bắt buộc (title/slug/content), bỏ qua bài.');
          continue;
        }

        const finalSlug = toSlug(rewritten.slug || rewritten.title);
        // Kiểm tra kép sau khi AI sinh: slug / tiêu đề toàn cục (0.50) +
        // cùng chuyên mục (0.35 + thực thể chính) + cùng ảnh thật (không tính ảnh fallback dùng chung).
        const catTitles = publishedTitlesByCat[feed.category] || [];
        const dupSameCat = catTitles.some((t) => isSameStory(t, rewritten.title));
        const dupGlobal = publishedTitles.some((t) => isSimilarTitle(t, rewritten.title));
        const dupThumb = isFingerprintableThumb(extractedThumbnail) && publishedThumbs.has(extractedThumbnail);
        if (publishedSlugs.has(finalSlug) || dupSameCat || dupGlobal || dupThumb) {
          console.log(`⏩ [AI Dup Check] Bài AI sinh ra trùng với nội dung đã có (${finalSlug}), bỏ qua.`);
          continue;
        }

        let aiTags = Array.isArray((rewritten as any).tags) && (rewritten as any).tags.length > 0
          ? (rewritten as any).tags.map(String).slice(0, 6)
          : ['AI', 'AutoBlogger', 'News'];

        // Tự động bổ sung tag chuyên mục con thể thao chính xác
        if (feed.category === 'sports') {
          const lowerFeed = feed.url.toLowerCase();
          const fullText = `${rewritten.title} ${rewritten.excerpt} ${(rewritten.content || '').slice(0, 300)}`.toLowerCase();
          if (lowerFeed.includes('tennis') || /tennis|quần vợt|alcaraz|djokovic|sinner/.test(fullText)) {
            if (!aiTags.includes('Quần Vợt')) aiTags.unshift('Quần Vợt');
          } else if (lowerFeed.includes('hau-truong') || /hậu trường|vạ miệng|đời tư|scandal/.test(fullText)) {
            if (!aiTags.includes('Hậu Trường')) aiTags.unshift('Hậu Trường');
          } else if (/f1|formula 1|đua xe|verstappen|hamilton|ferrari/.test(fullText)) {
            if (!aiTags.includes('Đua Xe F1')) aiTags.unshift('Đua Xe F1');
          } else if (/bóng rổ|nba|lakers|warriors|curry|lebron/.test(fullText)) {
            if (!aiTags.includes('Bóng Rổ')) aiTags.unshift('Bóng Rổ');
          } else if (/esports|thể thao điện tử|liên minh|lmht|faker|t1/.test(fullText)) {
            if (!aiTags.includes('Esports')) aiTags.unshift('Esports');
          } else {
            if (!aiTags.includes('Bóng Đá')) aiTags.unshift('Bóng Đá');
          }
        }

        const sourceNameSafe = (rewritten as any).sourceName ? yamlEscape((rewritten as any).sourceName) : '';
        const sourceUrlSafe = (rewritten as any).sourceUrl ? yamlEscape((rewritten as any).sourceUrl) : '';

        const mdxContent = `---
title: "${yamlEscape(rewritten.title).slice(0, 200)}"
excerpt: "${yamlEscape(rewritten.excerpt).slice(0, 500)}"
category: "${feed.category}"
publishedAt: "${new Date().toISOString()}"
thumbnail: "${extractedThumbnail}"
tags: ${JSON.stringify(aiTags)}
author: "Ban Biên Tập News Studio"
slug: "${finalSlug}"
sourceName: "${sourceNameSafe}"
sourceUrl: "${sourceUrlSafe}"
---

${rewritten.content}
`;

        const filePath = path.join(POSTS_DIR, `${finalSlug}.mdx`);
        
        if (!fs.existsSync(filePath)) {
          fs.writeFileSync(filePath, mdxContent, 'utf8');
          console.log(`✅ Successfully published (MDX): ${filePath}`);
          articlesProcessed++;
          perCatPublished[feed.category] = (perCatPublished[feed.category] || 0) + 1;
        } else {
          console.log(`⏩ Article already exists, skipping: ${finalSlug}`);
        }

        // Đánh dấu vào bộ nhớ để các feed phía sau không bao giờ trùng bài này
        publishedSlugs.add(finalSlug);
        publishedSlugs.add(toSlug(latestItem.title));
        publishedTitles.push(rewritten.title);
        publishedTitles.push(latestItem.title);
        trackPublished(feed.category, rewritten.title, extractedThumbnail);

        // Đẩy lên Sanity làm Source of Truth (nếu có SANITY_API_TOKEN + PROJECT_ID)
        try {
          const ok = await pushArticleToSanity({
            slug: finalSlug,
            title: rewritten.title,
            excerpt: rewritten.excerpt,
            content: rewritten.content,
            category: feed.category as 'world' | 'tech' | 'blockchain' | 'game' | 'finance' | 'lifestyle' | 'sports' | 'entertainment' | 'education' | 'science',
            tags: aiTags,
            thumbnail: extractedThumbnail,
            author: 'Ban Biên Tập News Studio',
            publishedAt: new Date().toISOString(),
          });
          console.log(ok ? `☁️ Pushed to Sanity: ${finalSlug}` : `💾 Sanity chưa cấu hình — giữ MDX local: ${finalSlug}`);
        } catch (e) {
          console.error('Sanity push error (giữ MDX):', e);
        }

        // CƠ CHẾ CHỐNG QUÁ TẢI 4: Sleep 3 giây giữa mỗi bài để tản nhiệt CPU và tránh API Rate Limit
        console.log('⏳ Đang nghỉ 3 giây làm mát hệ thống...');
        await sleep(3000);

      } catch (error) {
        console.error(`❌ Failed to process feed ${feed.url}:`, error);
      }
    }
  } finally {
    // Dọn dẹp Lock File dù chạy xong hay bị lỗi
    if (fs.existsSync(LOCK_FILE)) {
      fs.unlinkSync(LOCK_FILE);
      console.log('🔓 Đã xóa Lock file. Giải phóng tiến trình.');
    }
    console.log('🏁 Autoblogger finished.');
  }
}

runAutoblogger()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('❌ Autoblog fatal crash:', err);
    process.exit(1);
  });
