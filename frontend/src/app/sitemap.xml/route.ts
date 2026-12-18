import { NextResponse } from 'next/server';
import { escapeXml, getSitemapChunkIds } from '@/lib/sitemap-data';
import { SITE_URL } from '@/lib/site';

export const revalidate = 3600;

export async function GET() {
  const ids = await getSitemapChunkIds();
  const base = SITE_URL.replace(/\/$/, '');
  const now = new Date().toISOString();

  const entries = ids
    .map(
      (id) =>
        `  <sitemap>\n    <loc>${escapeXml(`${base}/sitemap/${id}.xml`)}</loc>\n    <lastmod>${now}</lastmod>\n  </sitemap>`
    )
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</sitemapindex>\n`;

  return new NextResponse(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=600',
    },
  });
}
