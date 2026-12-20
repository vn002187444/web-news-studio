import { createClient, type SanityClient } from '@sanity/client';
import { decodeEscapedUnicode, normalizeArticleMarkdown } from './site';

function readEnv(name: string): string {
  // Next.js inlines process.env.NEXT_PUBLIC_* only on static literal access.
  // Dynamic access process.env[name] misses build-time inlined values.
  if (name === 'NEXT_PUBLIC_SANITY_PROJECT_ID') {
    const v = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID;
    if (typeof v === 'string' && v) return v;
  }
  if (name === 'NEXT_PUBLIC_SANITY_DATASET') {
    const v = process.env.NEXT_PUBLIC_SANITY_DATASET;
    if (typeof v === 'string' && v) return v;
  }
  const direct = (process.env as any)?.[name];
  if (typeof direct === 'string' && direct) return direct;
  try {
    // OpenNext/Cloudflare runtime bindings
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { getCloudflareContext } = require('@opennextjs/cloudflare');
    const ctx = getCloudflareContext?.();
    const v = ctx?.env?.[name];
    if (typeof v === 'string' && v) return v;
  } catch {
    // ignore - not in cloudflare runtime
  }
  return '';
}

function getSanityConfig() {
  const projectId = readEnv('NEXT_PUBLIC_SANITY_PROJECT_ID') || readEnv('SANITY_PROJECT_ID') || 'cb3cdnq7';
  const dataset = readEnv('NEXT_PUBLIC_SANITY_DATASET') || readEnv('SANITY_DATASET') || 'production';
  const apiVersion = readEnv('SANITY_API_VERSION') || '2026-01-01';
  const token = readEnv('SANITY_API_TOKEN');
  return { projectId, dataset, apiVersion, token };
}

export function isSanityConfigured(): boolean {
  const { projectId, token } = getSanityConfig();
  return Boolean(projectId && token);
}

let publicClient: SanityClient | null = null;
let writeClient: SanityClient | null = null;

export function getSanityClient(withToken = false): SanityClient | null {
  const cfg = getSanityConfig();
  const { projectId, dataset, apiVersion, token } = cfg;
  if (!projectId) {
    const direct = (process.env as any)?.NEXT_PUBLIC_SANITY_PROJECT_ID;
    const direct2 = (process.env as any)?.SANITY_PROJECT_ID;
    let ctxPid = '';
    try { const { getCloudflareContext } = require('@opennextjs/cloudflare'); ctxPid = getCloudflareContext?.()?.env?.NEXT_PUBLIC_SANITY_PROJECT_ID || ''; } catch {}
    throw new Error(`[sanity] missing projectId t1=${typeof direct} l1=${String(direct||'').length} t2=${typeof direct2} l2=${String(direct2||'').length} ctxPid=${String(ctxPid).length} cfgPid=${String(cfg.projectId||'').length} keys=${Object.keys(process.env||{}).filter(k=>k.includes('SANITY')).join(',')}`);
  }
  if (withToken) {
    if (!token) { throw new Error(`[sanity] missing token projectId=${projectId}`); }
    if (!writeClient) {
      writeClient = createClient({
        projectId,
        dataset,
        apiVersion,
        useCdn: false,
        token,
        perspective: 'published',
      });
    }
    if (!writeClient) { throw new Error('[sanity] createClient returned falsy'); }
    return writeClient;
  }
  if (!publicClient) {
    publicClient = createClient({
      projectId,
      dataset,
      apiVersion,
      useCdn: true,
      perspective: 'published',
    });
  }
  return publicClient;
}

export interface PortableTextSpan {
  _type: 'span';
  _key: string;
  text: string;
  marks?: string[];
  _href?: string;
}

export interface PortableTextMarkDef {
  _type: 'link';
  _key: string;
  href: string;
}

export interface PortableTextBlock {
  _type: 'block';
  _key: string;
  style: string;
  children: PortableTextSpan[];
  markDefs?: PortableTextMarkDef[];
  listItem?: string;
  level?: number;
}

export type PortableTextCustomBlock =
  | { _type: 'keyTakeaways'; _key: string; items: string[] }
  | { _type: 'faqItem'; _key: string; question: string; answer: string }
  | { _type: 'sourceAttribution'; _key: string; sourceName: string; sourceUrl?: string; note?: string }
  | { _type: 'chartEmbed'; _key: string; symbol: string; caption?: string }
  | Record<string, any>;

export interface SanityArticle {
  _id: string;
  slug: string;
  title: string;
  excerpt: string;
  content?: string; // markdown (cũ — fallback, chỉ fetch ở BY_SLUG_QUERY)
  body?: Array<PortableTextBlock | PortableTextCustomBlock>; // Portable Text (mới — ưu tiên render, chỉ fetch ở BY_SLUG_QUERY)
  category: 'world' | 'tech' | 'blockchain' | 'game' | 'finance' | 'lifestyle' | 'sports' | 'entertainment' | 'education' | 'science';
  tags: string[];
  thumbnail: string;
  author: string;
  publishedAt: string;
  authorDetail?: { name: string; role?: string; bio?: string; avatar?: string } | null;
  categoryDetail?: { title: string; icon?: string; color?: string } | null;
  schemaJsonLd?: string | Record<string, any> | null;
  isLegacyBoilerplate?: boolean;
  // English twin (`_type: "post"`, `language: "en"`) only fields.
  language?: string;
  seoTitle?: string;
  seoDescription?: string;
  canonicalUrl?: string;
}

const LIST_QUERY = `*[_type == "article" && defined(slug.current)] | order(publishedAt desc) [0...100] {
  _id,
  "slug": slug.current,
  title, excerpt, category, tags, thumbnail, author, publishedAt,
  "isLegacyBoilerplate": (
    content match "Bài viết tóm lược bối cảnh, điểm chính và tác động thực tiễn" ||
    content match "đang thu hút chú ý và cần được theo dõi qua nguồn thông tin đáng tin cậy"
  ),
  "authorDetail": authorRef->{name, role, bio, avatar}, "categoryDetail": categoryRef->{title, icon, color}
}`;

const BY_SLUG_QUERY = `*[_type == "article" && slug.current == $slug][0] {
  _id,
  "slug": slug.current,
  title, excerpt, content, body, category, tags, thumbnail, author, publishedAt, schemaJsonLd, "authorDetail": authorRef->{name, role, bio, avatar}, "categoryDetail": categoryRef->{title, icon, color}
}`;

// UAPP v2.1 English twins are stored as isolated `_type: "post"` docs with
// `language: "en"` (see uapp-v21-bilingual-helper.ts). The Vietnamese article
// query above must stay `_type == "article"` so feeds/sitemaps never duplicate,
// but the /en/ article route reads the matching twin through this query.
// `thumbnail` is aliased from `mainImageUrl` so callers share one SanityArticle shape.
const EN_BY_SLUG_QUERY = `*[_type == "post" && language == "en" && slug.current == $slug][0] {
  _id,
  "slug": slug.current,
  title, excerpt, content, body, category, tags,
  "thumbnail": coalesce(mainImageUrl, thumbnail, ""),
  author, publishedAt, seoTitle, seoDescription, canonicalUrl, language,
  "authorDetail": authorRef->{name, role, bio, avatar}, "categoryDetail": categoryRef->{title, icon, color}
}`;

const BY_CATEGORY_QUERY = `*[_type == "article" && category == $category] | order(publishedAt desc) [0...50] {
  _id,
  "slug": slug.current,
  title, excerpt, category, tags, thumbnail, author, publishedAt, "authorDetail": authorRef->{name, role, bio, avatar}, "categoryDetail": categoryRef->{title, icon, color}
}`;

const SANITY_FETCH_TIMEOUT_MS = 8000;

async function fetchWithTimeout<T>(client: SanityClient, query: string, params: Record<string, unknown> = {}): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      client.fetch<T>(query, params),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Sanity fetch timeout')), SANITY_FETCH_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchSanityPosts(): Promise<SanityArticle[] | null> {
  const c = getSanityClient(false);
  if (!c) return null;
  try {
    return await fetchWithTimeout<SanityArticle[]>(c, LIST_QUERY);
  } catch (e) {
    console.error('[sanity] fetch posts failed, fallback MDX:', e);
    return null;
  }
}

export async function fetchSanityPost(slug: string, locale: string = 'vi'): Promise<SanityArticle | null> {
  const c = getSanityClient(false);
  if (!c) return null;
  try {
    // English article routes read the isolated `post`/`language=en` twin.
    // A missing twin returns null and the caller falls back to the VI article
    // shape rather than crashing; getPostUnified decides the final fallback.
    if (locale === 'en') {
      return await fetchWithTimeout<SanityArticle | null>(c, EN_BY_SLUG_QUERY, { slug });
    }
    return await fetchWithTimeout<SanityArticle | null>(c, BY_SLUG_QUERY, { slug });
  } catch {
    return null;
  }
}

export async function fetchSanityByCategory(category: string): Promise<SanityArticle[] | null> {
  const c = getSanityClient(false);
  if (!c) return null;
  try {
    return await fetchWithTimeout<SanityArticle[]>(c, BY_CATEGORY_QUERY, { category });
  } catch {
    return null;
  }
}

function stripHtmlTags(input: string): string {
  return input
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?(?:div|p|span|strong|em|b|i|details|summary|a|ul|ol|li)[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Chuyển markdown (bot AI sinh) sang Portable Text blocks để lưu field `body`. */
export function markdownToBlocks(md: string): Array<PortableTextBlock | PortableTextCustomBlock> {
  const key = () => Math.random().toString(36).slice(2, 10);
  const parseSpans = (text: string): { children: PortableTextSpan[], markDefs: PortableTextMarkDef[] } => {
    const children: PortableTextSpan[] = [];
    const markDefs: PortableTextMarkDef[] = [];
    const tokenRe = /(\[([^\]]+)\]\(([^)]+)\)|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    const pushText = (t: string, marks?: string[]) => {
      if (!t) return;
      const span: PortableTextSpan = { _type: 'span', _key: key(), text: t };
      if (marks && marks.length > 0) span.marks = marks;
      children.push(span);
    };
    let li = 0;
    while ((m = tokenRe.exec(text)) !== null) {
      pushText(text.slice(last, m.index));
      if (m[2] !== undefined && m[3] !== undefined) {
        const linkKey = `link-${li++}-${key()}`;
        pushText(m[2], [linkKey]);
        markDefs.push({ _type: 'link', _key: linkKey, href: m[3].trim() });
      } else if (m[4] !== undefined) {
        pushText(m[4], ['strong']);
      } else if (m[5] !== undefined) {
        pushText(m[5], ['strong']);
      } else if (m[6] !== undefined) {
        pushText(m[6], ['em']);
      }
      last = m.index + m[0].length;
    }
    pushText(text.slice(last));
    return { children, markDefs };
  };

  // Chuẩn hóa markdown đầu vào (decode \uXXXX, bỏ fence ```markdown, Meta Description, heading thừa)
  let normalized = normalizeArticleMarkdown(md);
  const extractedFaqs: Array<{ question: string; answer: string }> = [];
  normalized = normalized.replace(/<details[\s\S]*?<\/details>/gi, (block) => {
    const sumMatch = block.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i);
    const rawQ = sumMatch ? stripHtmlTags(sumMatch[1]).replace(/^Q\s*[:.\-]?\s*/i, '').trim() : '';
    const afterSummary = sumMatch ? block.slice(block.indexOf('</summary>') + '</summary>'.length) : block;
    const rawA = stripHtmlTags(afterSummary).replace(/^A\s*[:.\-]?\s*/i, '').trim();
    if (rawQ && rawA) {
      const idx = extractedFaqs.push({ question: rawQ, answer: rawA }) - 1;
      return `\n__FAQ_TOKEN_${idx}__\n`;
    }
    return '\n';
  });

  let sourceName = '';
  let sourceUrl = '';
  let editorialNote = '';
  normalized = normalized.replace(/<div[^>]*>[\s\S]*?Nguồn tin gốc:\s*([^<\n]+)[\s\S]*?<\/div>(?:\s*<\/div>)?/gi, (block, src) => {
    sourceName = stripHtmlTags(src);
    const hrefMatch = block.match(/href=["']([^"']+)["']/i);
    if (hrefMatch?.[1]) sourceUrl = hrefMatch[1].trim();
    return '\n';
  });
  normalized = normalized.replace(/<div[^>]*>[\s\S]*?Lưu ý biên tập:[\s\S]*?<\/div>(?:\s*<\/div>)?/gi, (block) => {
    editorialNote = stripHtmlTags(block).replace(/^🛡️\s*/, '').replace(/^Lưu ý biên tập:\s*/i, '').trim();
    return '\n';
  });

  const blocks: Array<PortableTextBlock | PortableTextCustomBlock> = [];
  const lines = normalized.split('\n');
  let i = 0;
  let inFaqSection = false;

  while (i < lines.length) {
    const line = lines[i].trim();
    i++;
    if (!line || line === '---') continue;

    // Placeholder FAQ đã trích xuất từ <details>
    const faqTokenMatch = line.match(/^__FAQ_TOKEN_(\d+)__$/);
    if (faqTokenMatch) {
      const item = extractedFaqs[Number(faqTokenMatch[1])];
      if (item) {
        blocks.push({ _type: 'faqItem', _key: key(), question: item.question, answer: item.answer });
      }
      continue;
    }

    // Nếu dòng chứa thẻ <img src="..."> (từ RSS HTML fallback), trích xuất thành image block chuẩn
    if (/<img\b[^>]*src=["']([^"']+)["']/i.test(line)) {
      const imgMatch = line.match(/<img\b[^>]*src=["']([^"']+)["'][^>]*>/i);
      const altMatch = line.match(/<img\b[^>]*alt=["']([^"']*)["']/i);
      if (imgMatch?.[1]) {
        blocks.push({
          _type: 'image',
          _key: key(),
          url: imgMatch[1].replace(/&amp;/g, '&'),
          alt: altMatch?.[1] || 'Minh họa bài viết',
        });
      }
      const remainder = stripHtmlTags(line.replace(/<img\b[^>]*>/gi, ' '));
      if (remainder) {
        const { children, markDefs } = parseSpans(remainder);
        if (children.length > 0) blocks.push({ _type: 'block', _key: key(), style: 'normal', children, markDefs });
      }
      continue;
    }

    // Dòng HTML thuần còn sót lại
    if (/^<\/?(?:div|details|summary|span|p|a|section|article|figure|figcaption)\b/i.test(line)) {
      const cleaned = stripHtmlTags(line);
      if (!cleaned || /^Xem bài gốc/i.test(cleaned)) continue;
      const { children, markDefs } = parseSpans(cleaned);
      if (children.length > 0) blocks.push({ _type: 'block', _key: key(), style: 'normal', children, markDefs });
      continue;
    }

    if (/^#{1,2}\s+/.test(line) && !line.startsWith('### ')) {
      const rawHeading = line.replace(/^#{1,2}\s+/, '');
      const headingText = stripHtmlTags(rawHeading)
        .replace(/^(?:#{1,6}\s+)+/, '')
        .replace(/^H[1-6]\s*:\s*/i, '')
        .trim();
      if (!headingText) continue;
      const isTakeaways = /^(?:những\s+)?điểm chính|key\s*takeaways/i.test(headingText);
      inFaqSection = /câu hỏi thường gặp|faq/i.test(headingText);

      if (isTakeaways) {
        const items: string[] = [];
        while (i < lines.length) {
          const next = lines[i].trim();
          if (!next) { i++; continue; }
          if (/^(?:[-*]|\d+\.)\s+/.test(next)) {
            items.push(stripHtmlTags(next.replace(/^(?:[-*]|\d+\.)\s+/, '').replace(/\*\*/g, '')));
            i++;
          } else {
            break;
          }
        }
        if (items.length > 0) {
          blocks.push({ _type: 'keyTakeaways', _key: key(), items });
          continue;
        }
      }

      const { children, markDefs } = parseSpans(headingText);
      blocks.push({ _type: 'block', _key: key(), style: 'h2', children, markDefs });
      continue;
    }

    if (/^#{3,6}\s+/.test(line)) {
      const h3Text = stripHtmlTags(line.replace(/^#{3,6}\s+/, ''))
        .replace(/^(?:#{1,6}\s+)+/, '')
        .replace(/^H[1-6]\s*:\s*/i, '')
        .trim();
      if (!h3Text) continue;
      // Nếu đang trong mục FAQ và gặp "### Q: ..." hoặc "### Câu hỏi?" -> ghép với câu trả lời bên dưới
      if (inFaqSection) {
        const qClean = h3Text.replace(/^(?:Q|Hỏi)\s*\d*\s*[:.\-]\s*/i, '').trim();
        const ansParts: string[] = [];
        while (i < lines.length) {
          const next = lines[i].trim();
          if (!next) { i++; if (ansParts.length > 0) break; continue; }
          if (next.startsWith('#') || /^__FAQ_TOKEN_/.test(next)) break;
          ansParts.push(stripHtmlTags(next.replace(/^(?:A|Đáp|Trả lời)\s*[:.\-]\s*/i, '').replace(/\*\*/g, '')));
          i++;
        }
        if (qClean && ansParts.length > 0) {
          blocks.push({ _type: 'faqItem', _key: key(), question: qClean, answer: ansParts.join(' ') });
          continue;
        }
      }
      const { children, markDefs } = parseSpans(h3Text);
      blocks.push({ _type: 'block', _key: key(), style: 'h3', children, markDefs });
      continue;
    }

    if (line.startsWith('> ')) {
      const { children, markDefs } = parseSpans(line.slice(2).trim());
      if (children.length > 0) {
        blocks.push({ _type: 'block', _key: key(), style: 'blockquote', children, markDefs });
      }
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      const { children, markDefs } = parseSpans(line.replace(/^[-*]\s+/, ''));
      blocks.push({ _type: 'block', _key: key(), style: 'normal', listItem: 'bullet', level: 1, children, markDefs });
      continue;
    }

    // FAQ dạng **Q: ...** hoặc Q: ...
    if (inFaqSection && /^(?:\*\*)?(?:Q|Hỏi)\s*\d*\s*[:.\-]/i.test(line)) {
      const qClean = stripHtmlTags(line).replace(/\*\*/g, '').replace(/^(?:Q|Hỏi)\s*\d*\s*[:.\-]?\s*/i, '').trim();
      const ansParts: string[] = [];
      while (i < lines.length) {
        const next = lines[i].trim();
        if (!next) { i++; if (ansParts.length > 0) break; continue; }
        if (next.startsWith('#') || /^(?:\*\*)?(?:Q|Hỏi)\s*\d*\s*[:.\-]/i.test(next) || /^__FAQ_TOKEN_/.test(next)) break;
        ansParts.push(stripHtmlTags(next).replace(/\*\*/g, '').replace(/^(?:A|Đáp|Trả lời)\s*[:.\-]\s*/i, '').trim());
        i++;
      }
      if (qClean && ansParts.length > 0) {
        blocks.push({ _type: 'faqItem', _key: key(), question: qClean, answer: ansParts.join(' ') });
        continue;
      }
    }

    const cleanedLine = /<[a-z][^>]*>/i.test(line) ? stripHtmlTags(line) : line;
    if (!cleanedLine) continue;
    const { children, markDefs } = parseSpans(cleanedLine.replace(/^\d+\.\s+/, ''));
    if (children.length === 0) continue;
    blocks.push({ _type: 'block', _key: key(), style: 'normal', children, markDefs });
  }

  if (sourceName || editorialNote) {
    blocks.push({
      _type: 'sourceAttribution',
      _key: key(),
      sourceName: sourceName || 'Tổng hợp Quốc tế',
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(editorialNote ? { note: editorialNote } : {}),
    });
  }

  return blocks;
}

function resolveTradingViewSymbol(category: string, text: string): { symbol: string; caption: string } | null {
  const t = text.toLowerCase();
  if (category === 'blockchain') {
    if (/\b(ethereum|eth)\b/i.test(t)) return { symbol: 'BINANCE:ETHUSDT', caption: 'Biểu đồ giá Ethereum (ETH/USDT) thời gian thực' };
    if (/\b(solana|sol)\b/i.test(t)) return { symbol: 'BINANCE:SOLUSDT', caption: 'Biểu đồ giá Solana (SOL/USDT) thời gian thực' };
    if (/\b(ripple|xrp)\b/i.test(t)) return { symbol: 'BINANCE:XRPUSDT', caption: 'Biểu đồ giá XRP (XRP/USDT) thời gian thực' };
    return { symbol: 'BINANCE:BTCUSDT', caption: 'Biểu đồ giá Bitcoin (BTC/USDT) thời gian thực' };
  }
  if (category === 'finance') {
    if (/(giá vàng|\bvàng\b|\bgold\b|\bxau\b)/i.test(t)) return { symbol: 'OANDA:XAUUSD', caption: 'Biểu đồ giá Vàng thế giới (XAU/USD)' };
    if (/(giá dầu|dầu thô|\bbrent\b|\bwti\b)/i.test(t)) return { symbol: 'TVC:USOIL', caption: 'Biểu đồ giá Dầu thô WTI (USOIL)' };
    if (/\b(nvidia|nvda)\b/i.test(t)) return { symbol: 'NASDAQ:NVDA', caption: 'Biểu đồ cổ phiếu NVIDIA (NASDAQ: NVDA)' };
    if (/\b(apple|aapl)\b/i.test(t)) return { symbol: 'NASDAQ:AAPL', caption: 'Biểu đồ cổ phiếu Apple (NASDAQ: AAPL)' };
    if (/\b(tesla|tsla)\b/i.test(t)) return { symbol: 'NASDAQ:TSLA', caption: 'Biểu đồ cổ phiếu Tesla (NASDAQ: TSLA)' };
    if (/(vn-index|vnindex|chứng khoán việt)/i.test(t)) return { symbol: 'HOSE:VNINDEX', caption: 'Biểu đồ chỉ số VN-Index' };
    if (/(tỷ giá|usd\/vnd|đô la mỹ)/i.test(t)) return { symbol: 'FX_IDC:USDVND', caption: 'Biểu đồ tỷ giá USD/VND' };
    return { symbol: 'SP:SPX', caption: 'Biểu đồ chỉ số thị trường S&P 500' };
  }
  return null;
}

/** Tự động chèn 1 biểu đồ TradingView vào giữa bài viết dài ở chuyên mục finance/blockchain. */
export function injectChartEmbedIfEligible(
  blocks: Array<PortableTextBlock | PortableTextCustomBlock>,
  category: string,
  title: string
): Array<PortableTextBlock | PortableTextCustomBlock> {
  if (!Array.isArray(blocks) || blocks.length < 10) return blocks;
  if (category !== 'finance' && category !== 'blockchain') return blocks;
  if (blocks.some((b: any) => b?._type === 'chartEmbed')) return blocks;

  const plainText = blocks
    .map((b: any) => (b?._type === 'block' && Array.isArray(b.children) ? b.children.map((c: any) => c.text || '').join(' ') : ''))
    .join(' ');
  const wordCount = plainText.trim().split(/\s+/).filter(Boolean).length;
  if (wordCount < 650) return blocks;

  const resolved = resolveTradingViewSymbol(category, `${title} ${plainText}`);
  if (!resolved) return blocks;

  // Tìm vị trí chèn an toàn (~45% bài, sau một đoạn normal, trước FAQ/attribution)
  let insertAt = Math.floor(blocks.length * 0.45);
  while (insertAt < blocks.length - 3) {
    const cur: any = blocks[insertAt];
    if (cur?._type === 'faqItem' || cur?._type === 'sourceAttribution') break;
    if (cur?._type === 'block' && cur?.style === 'normal' && !cur?.listItem) {
      insertAt++;
      break;
    }
    insertAt++;
  }

  const next = [...blocks];
  next.splice(insertAt, 0, {
    _type: 'chartEmbed',
    _key: Math.random().toString(36).slice(2, 10),
    symbol: resolved.symbol,
    caption: resolved.caption,
  });
  return next;
}

function decodeDeepStrings<T>(value: T): T {
  if (typeof value === 'string') return decodeEscapedUnicode(value) as T;
  if (Array.isArray(value)) return value.map(decodeDeepStrings) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) out[k] = decodeDeepStrings(v);
    return out as T;
  }
  return value;
}

function stripFenceTokens(text: string): string {
  return text
    .replace(/^\s*```(?:markdown|md|html)?\s*$/gim, '')
    .replace(/\s*```(?:markdown|md|html)?\s*$/i, '')
    .replace(/^```(?:markdown|md|html)?\s*/i, '');
}

/**
 * Defense-in-depth sanitizer for Portable Text arrays already stored in Sanity.
 * Repairs unparsed single-block markdown dumps, literal \uXXXX escapes,
 * unrendered `# ` / `## ` / `H2:` headings, stray ``` fences, and leaked Meta Description lines.
 */
export function normalizePortableBody(
  body: Array<PortableTextBlock | PortableTextCustomBlock> | undefined | null,
  fallbackMarkdown?: string
): Array<PortableTextBlock | PortableTextCustomBlock> {
  if (!Array.isArray(body) || body.length === 0) {
    return fallbackMarkdown ? markdownToBlocks(fallbackMarkdown) : [];
  }

  const decoded = decodeDeepStrings(body);

  // Detect raw markdown dumped verbatim inside 1-2 normal blocks
  if (decoded.length <= 2) {
    const rawCombined = decoded
      .map((b: any) => (b?._type === 'block' && Array.isArray(b.children) ? b.children.map((c: any) => c?.text || '').join('') : ''))
      .join('\n\n');
    if (/(?:^|\n|\\n)#{1,3}\s+/.test(rawCombined) || /^```(?:markdown|md)/im.test(rawCombined)) {
      const source = fallbackMarkdown && fallbackMarkdown.length > rawCombined.length ? fallbackMarkdown : rawCombined;
      return markdownToBlocks(source);
    }
  }

  const out: Array<PortableTextBlock | PortableTextCustomBlock> = [];
  let skipNextMetaParagraph = false;

  for (let idx = 0; idx < decoded.length; idx++) {
    const b: any = decoded[idx];
    if (!b || typeof b !== 'object') continue;

    if (b._type === 'faqItem') {
      skipNextMetaParagraph = false;
      out.push({
        ...b,
        question: String(b.question || '')
          .replace(/^(?:#{1,6}\s+)+/, '')
          .replace(/^(?:Q|Hỏi)\s*\d*\s*[:.\-]\s*/i, '')
          .trim(),
        answer: stripFenceTokens(String(b.answer || '')).trim(),
      });
      continue;
    }

    if (b._type !== 'block' || !Array.isArray(b.children)) {
      skipNextMetaParagraph = false;
      out.push(b);
      continue;
    }

    const cleanedChildren = b.children.map((c: any) => ({
      ...c,
      text: typeof c?.text === 'string' ? stripFenceTokens(c.text) : c?.text,
    }));
    const fullText = cleanedChildren.map((c: any) => c?.text || '').join('');
    const trimmed = fullText.trim();

    if (!trimmed || trimmed === '---') {
      continue;
    }

    const metaMatch = trimmed.match(/^(?:\*\*|__)?(?:Meta\s*Description|Meta\s*Title|SEO\s*Title)(?:\*\*|__)?\s*:(?:\*\*|__)?\s*(.*)$/i);
    if (metaMatch) {
      skipNextMetaParagraph = !metaMatch[1] || !metaMatch[1].trim();
      // Remove preceding divider if any
      const prev: any = out[out.length - 1];
      if (prev?._type === 'block' && (prev.children || []).map((c: any) => c?.text || '').join('').trim() === '---') {
        out.pop();
      }
      continue;
    }

    if (skipNextMetaParagraph) {
      skipNextMetaParagraph = false;
      if (b.style === 'normal' && !b.listItem && !trimmed.startsWith('#')) {
        continue;
      }
    }

    let style = b.style || 'normal';
    let finalChildren = cleanedChildren;

    if (style === 'normal' && !b.listItem && /^#{1,6}\s+/.test(trimmed)) {
      const m = trimmed.match(/^(#{1,6})\s+(.+)$/);
      if (m) {
        style = m[1].length >= 3 ? 'h3' : 'h2';
        const headingClean = m[2].replace(/^(?:#{1,6}\s+)+/, '').replace(/^H[1-6]\s*:\s*/i, '').trim();
        if (!headingClean) continue;
        finalChildren = [{ _type: 'span', _key: cleanedChildren[0]?._key || 'h', text: headingClean }];
      }
    } else if (style === 'h2' || style === 'h3') {
      let strippedOnce = false;
      finalChildren = cleanedChildren.map((c: any) => {
        if (strippedOnce || typeof c?.text !== 'string' || !c.text.trim()) return c;
        strippedOnce = true;
        return {
          ...c,
          text: c.text.replace(/^\s*(?:#{1,6}\s+)+/, '').replace(/^\s*H[1-6]\s*:\s*/i, '').trimStart(),
        };
      });
    }

    const finalHeadingText = finalChildren.map((c: any) => c?.text || '').join('').trim();
    if (!finalHeadingText) continue;

    // Convert `h2: Điểm chính` + consecutive bullet blocks into a `keyTakeaways` block
    if (style === 'h2' && /^(?:những\s+)?điểm chính|key\s*takeaways/i.test(finalHeadingText)) {
      const items: string[] = [];
      let look = idx + 1;
      while (look < decoded.length) {
        const nextBlk: any = decoded[look];
        if (nextBlk?._type === 'block' && nextBlk?.listItem === 'bullet' && Array.isArray(nextBlk.children)) {
          const itemTxt = stripFenceTokens(nextBlk.children.map((c: any) => c?.text || '').join('')).trim();
          if (itemTxt) items.push(itemTxt);
          look++;
        } else {
          break;
        }
      }
      if (items.length > 0) {
        out.push({
          _type: 'keyTakeaways',
          _key: b._key || `kt-${idx}`,
          items,
        });
        idx = look - 1;
        continue;
      }
    }

    out.push({
      ...b,
      style,
      children: finalChildren,
    });
  }

  return out;
}

/** Ghi bài AI lên Sanity — dùng trong scripts/autoblog.ts (cần SANITY_API_TOKEN). */
export async function pushArticleToSanity(doc: Omit<SanityArticle, '_id'>): Promise<boolean> {
  const c = getSanityClient(true);
  if (!c) return false;
  try {
    const body = doc.body && doc.body.length > 0 ? doc.body : markdownToBlocks(doc.content || '');
    const cat = (doc.category || 'tech') as string;
    const refs: { authorRef?: { _type: string, _ref: string }, categoryRef?: { _type: string, _ref: string } } = {};
    // Seed S3 dùng _id cố định author-<cat> / category-<cat>
    refs.authorRef = { _type: 'reference', _ref: `author-${cat}` };
    refs.categoryRef = { _type: 'reference', _ref: `category-${cat}` };
    const existing = await c.fetch(`*[_type == "article" && slug.current == $slug][0]._id`, { slug: doc.slug });
    if (existing) {
      await c.patch(existing).set({ ...doc, body, ...refs, slug: undefined }).commit();
      return true;
    }
    await c.create({
      _type: 'article',
      _id: `article-${doc.slug}`,
      title: doc.title,
      slug: { _type: 'slug', current: doc.slug },
      excerpt: doc.excerpt,
      content: doc.content,
      body,
      ...refs,
      category: doc.category,
      tags: doc.tags,
      thumbnail: doc.thumbnail,
      author: doc.author,
      publishedAt: doc.publishedAt,
    });
    return true;
  } catch (e) {
    console.error('[sanity] push failed:', e);
    return false;
  }
}
