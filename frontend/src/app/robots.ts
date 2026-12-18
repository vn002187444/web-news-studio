import { MetadataRoute } from 'next';
import { absoluteUrl } from '@/lib/site';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/api/og'],
        disallow: ['/api/', '/admin/', '/studio/'],
      },
      {
        userAgent: 'ClaudeBot',
        allow: ['/', '/api/og'],
        disallow: ['/api/', '/admin/', '/studio/'],
        crawlDelay: 5,
      },
      {
        // Đồng bộ với middleware.ts: chặn các bot càn quét quá khích (Reflectionbot, Bytespider, PetalBot, Amazonbot)
        // Cho phép các bot AI tìm kiếm (GPTBot, ClaudeBot, PerplexityBot, OAI-SearchBot) crawl để tăng view & thứ hạng SEO
        userAgent: [
          'Reflectionbot',
          'Bytespider',
          'PetalBot',
          'Amazonbot',
        ],
        disallow: ['/'],
      },
    ],
    sitemap: [absoluteUrl('/sitemap.xml'), absoluteUrl('/sitemap-news.xml')],
  };
}
