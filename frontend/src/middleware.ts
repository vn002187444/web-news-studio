import createMiddleware from 'next-intl/middleware';
import { routing } from './i18n/routing';
import { NextRequest, NextResponse } from 'next/server';
import { resolveLegacyArticlePath } from './lib/legacy-redirect';

const handleI18nRouting = createMiddleware(routing);

// Chỉ chặn các bot càn quét quá khích (Abusive / Hyper-aggressive Scrapers) gây cạn kiệt CPU Worker
// Tuyệt đối CHO PHÉP các AI bot chính thống giúp tăng view, trích dẫn nguồn và index SEO (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, Googlebot...)
const AGGRESSIVE_ABUSIVE_BOT_REGEX = /Reflectionbot|Bytespider|PetalBot|Amazonbot/i;

export default async function middleware(request: NextRequest) {
  const ua = request.headers.get('user-agent') || '';

  // 1. Chặn đứng bot càn quét quá khích ngốn hàng nghìn request/ngày (như Reflectionbot - 4,963 reqs/ngày)
  // Trả về 403 Forbidden ngay tại tầng Edge trong 0.01ms, triệt tiêu 100% tài nguyên CPU lãng phí
  if (AGGRESSIVE_ABUSIVE_BOT_REGEX.test(ua)) {
    return new NextResponse('Access Denied: Abusive Scraper Bot Restricted.', {
      status: 403,
      headers: {
        'Content-Type': 'text/plain',
        'Cache-Control': 'public, max-age=86400, s-maxage=86400',
      },
    });
  }

  // 2. Xử lý subrequests từ Cloudflare Early Hints ('nginx-ssl early hints')
  // Cloudflare Early Hints gửi probe nội bộ. Nếu trả về 204 ngay lập tức, Worker sẽ không chạy SSR đầy đủ,
  // loại bỏ hoàn toàn lỗi 504 exceededResources (394-522 lỗi trên dashboard).
  if (ua.includes('early hints') || ua.includes('early-hints')) {
    return new NextResponse(null, {
      status: 204,
      headers: {
        'Cache-Control': 'public, max-age=3600',
      },
    });
  }

  const { pathname, search } = request.nextUrl;

  // 1. Chặn đứng các bot / scanner thăm dò file nhạy cảm và lỗ hổng (.env, .git, .aws, .json, .yml, .sql, .php, wp-admin...)
  // Trả về 404 Not Found ngay tại tầng Edge trong 0.01ms, ngăn lọt vào [locale] khiến next-intl gọi headers() gây HTTP 500
  if (
    /^\/(\.env|\.git|\.aws|\.svn|\.config|\.npmrc|\.bash_history|wp-admin|wp-login|xmlrpc)/i.test(pathname) ||
    /\.(env|git|yml|yaml|ini|sql|bak|config|php|asp|aspx|json|js|md|key|save|old|log|sh|py|rb|pl|cgi)$/i.test(pathname) ||
    (!/^\/(vi|en)(\/|$)/i.test(pathname) && pathname.includes('.'))
  ) {
    return new NextResponse('Not Found', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=86400, s-maxage=86400',
      },
    });
  }

  // 2. Chống lỗi 404 do nhân đôi locale (/vi/vi/..., /en/vi/..., /vi/en/...)
  const doubleLocaleMatch = pathname.match(/^\/(vi|en)\/(vi|en)(\/.*)?$/);
  if (doubleLocaleMatch) {
    const primaryLocale = doubleLocaleMatch[1];
    const rest = doubleLocaleMatch[3] || '';
    const redirectUrl = new URL(`/${primaryLocale}${rest}${search}`, request.url);
    return NextResponse.redirect(redirectUrl, 301);
  }

  // 2b. Chuyển hướng trực tiếp 1-hop 301 từ đường dẫn cũ (/bai-viet/:slug, /blog/:slug, /vi/bai-viet/:slug)
  // về URL chuẩn /vi/<category>/<slug> với timeout ngắn + fallback cục bộ, tránh redirect 2 bước hoặc 308.
  const legacyTarget = await resolveLegacyArticlePath(pathname, search);
  if (legacyTarget) {
    const redirectRes = NextResponse.redirect(new URL(legacyTarget, request.url), 301);
    redirectRes.headers.set(
      'Cache-Control',
      'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800'
    );
    return redirectRes;
  }

  // 3. Xử lý i18n chuẩn qua next-intl
  const response = handleI18nRouting(request);

  // 4. Chuẩn hóa mã chuyển hướng sang 301 Permanent Redirect (thay vì 307) cho SEO Googlebot
  if (response.status === 307 || response.status === 308) {
    const location = response.headers.get('location');
    if (location) {
      const redirectRes = NextResponse.redirect(new URL(location, request.url), 301);
      redirectRes.headers.set(
        'Cache-Control',
        'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800'
      );
      return redirectRes;
    }
  }

  // 5. Tối ưu Cache Edge Cloudflare:
  // Luôn xóa Set-Cookie trên các trang đọc tin công khai (GET) để Bot và khách lần đầu
  // không bị dính `Set-Cookie: NEXT_LOCALE=...` khiến Cloudflare Edge bypass cache.
  if (request.method === 'GET' && !pathname.startsWith('/studio') && !pathname.startsWith('/api')) {
    response.headers.delete('set-cookie');
  }

  return response;
}

export const config = {
  // Bỏ qua api/studio/_next và các file static thật sự; mọi đường dẫn dot-file/scanner khác (config.json, credentials.json...) đi qua middleware để trả 404 sạch
  matcher: [
    '/',
    '/(vi|en)/:path*',
    '/((?!api|studio|health|_next|_vercel|images/|data/|favicon\\.ico|apple-icon\\.png|icon\\.svg|icon-192x192\\.png|icon-512x512\\.png|file\\.svg|globe\\.svg|next\\.svg|vercel\\.svg|window\\.svg|robots\\.txt|sitemap\\.xml|sitemap/|sitemap-news\\.xml|manifest\\.webmanifest|llms\\.txt|sitemap\\.md).*)'
  ]
};
