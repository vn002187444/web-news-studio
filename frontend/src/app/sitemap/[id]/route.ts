import { NextResponse } from 'next/server';
import { escapeXml, getSitemapEntries } from '@/lib/sitemap-data';

export const revalidate = 3600;

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id: rawId } = await context.params;
  const match = /^(\d+)\.xml$/.exec(rawId || '');
  if (!match) {
    return new NextResponse('Not Found', { status: 404 });
  }

  const chunkId = Number(match[1]);
  const entries = await getSitemapEntries(chunkId);
  if (!entries) {
    return new NextResponse('Not Found', { status: 404 });
  }

  const body = entries
    .map((e) => {
      const parts = [`    <loc>${escapeXml(e.url)}</loc>`];
      if (e.lastModified) parts.push(`    <lastmod>${escapeXml(e.lastModified)}</lastmod>`);
      if (e.changeFrequency) parts.push(`    <changefreq>${escapeXml(e.changeFrequency)}</changefreq>`);
      if (typeof e.priority === 'number') parts.push(`    <priority>${e.priority}</priority>`);
      return `  <url>\n${parts.join('\n')}\n  </url>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;

  return new NextResponse(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=600',
    },
  });
}
