'use client';

import { PortableText, type PortableTextComponents } from '@portabletext/react';
import { Link } from '@/i18n/routing';
import imageUrlBuilder from '@sanity/image-url';
import AdaptiveImage from './AdaptiveImage';

const projectId = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || 'cb3cdnq7';
const dataset = process.env.NEXT_PUBLIC_SANITY_DATASET || 'production';
const imageBuilder = imageUrlBuilder({ projectId, dataset });

function safeHref(raw: unknown): string {
  const href = typeof raw === 'string' ? raw.trim() : '';
  if (!href) return '#';
  if (href.startsWith('/') || href.startsWith('#') || /^https?:\/\//i.test(href) || /^mailto:/i.test(href)) {
    return href;
  }
  return '#';
}

function urlFor(source: any) {
  try {
    return imageBuilder.image(source).auto('format').fit('max').width(1600).url();
  } catch {
    return null;
  }
}

function YoutubeEmbed({ url, caption }: { url: string; caption?: string }) {
  const id = (url.match(/(?:v=|youtu\.be\/|embed\/)([\w-]{6,})/) || [])[1] || '';
  if (!id) return null;
  return (
    <figure className="my-10">
      <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-black">
        <iframe
          src={`https://www.youtube.com/embed/${id}`}
          title={caption || 'Video'}
          loading="lazy"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          className="absolute inset-0 h-full w-full"
        />
      </div>
      {caption && <figcaption className="mt-2 text-sm text-gray-500">{caption}</figcaption>}
    </figure>
  );
}

const components: PortableTextComponents = {
  block: {
    h2: ({ children }) => <h2 className="font-serif text-3xl font-bold tracking-tight mt-12 mb-4">{children}</h2>,
    h3: ({ children }) => <h3 className="font-serif text-2xl font-bold tracking-tight mt-10 mb-3">{children}</h3>,
    normal: ({ children }) => <p className="my-5 leading-relaxed text-[1.05rem]">{children}</p>,
    blockquote: ({ children }) => (
      <blockquote className="my-8 border-l-4 border-red-600 pl-5 font-serif italic text-xl text-gray-700">{children}</blockquote>
    ),
  },
  list: {
    bullet: ({ children }) => <ul className="my-5 list-disc pl-6 space-y-2">{children}</ul>,
    number: ({ children }) => <ol className="my-5 list-decimal pl-6 space-y-2">{children}</ol>,
  },
  marks: {
    link: ({ children, value }) => {
      const href = safeHref(value?.href);
      const internal = href.startsWith('/');
      if (internal) {
        // Làm sạch tiền tố locale nếu có sẵn để Link của next-intl không sinh URL nhân đôi (/vi/vi/... hay /en/vi/...)
        const cleanHref = href.replace(/^\/(?:vi|en)(?=\/|$)/, '') || '/';
        return <Link href={cleanHref} className="text-red-600 no-underline hover:underline">{children}</Link>;
      }
      return <a href={href} target="_blank" rel="noopener noreferrer" className="text-red-600 no-underline hover:underline">{children}</a>;
    },
    strong: ({ children }) => <strong className="font-bold">{children}</strong>,
    em: ({ children }) => <em className="italic">{children}</em>,
  },
  types: {
    image: ({ value }: any) => {
      let resolvedSrc = '';
      if (value?.asset?._ref || value?.asset?._id) {
        resolvedSrc = urlFor(value) || '';
      }
      if (!resolvedSrc) {
        resolvedSrc = value?.url || value?.asset?.url || '';
      }
      const altText = value?.alt || value?.caption || 'News Studio Visual';
      const captionText = value?.caption;

      return (
        <figure className="my-10 overflow-hidden rounded-2xl bg-gray-100 border border-gray-200/60 shadow-sm dark:bg-neutral-900 dark:border-neutral-800">
          <div className="relative aspect-[16/10] md:aspect-[16/9] w-full overflow-hidden bg-gray-100 dark:bg-neutral-900">
            <AdaptiveImage
              src={resolvedSrc}
              alt={altText}
              fill
              sizes="(max-width: 1024px) 100vw, 900px"
              className="object-cover"
            />
          </div>
          {captionText && captionText.trim() && (
            <figcaption className="px-5 py-3 text-center font-sans text-xs italic text-gray-500 bg-gray-50/80 dark:bg-neutral-950/80 dark:text-neutral-400 border-t border-gray-100 dark:border-neutral-800">
              {captionText}
            </figcaption>
          )}
        </figure>
      );
    },
    keyTakeaways: ({ value }: any) => (
      <aside className="my-8 rounded-lg border border-amber-300 bg-amber-50 p-6">
        <h4 className="font-mono text-xs uppercase tracking-widest text-amber-700 mb-3">Những điểm chính</h4>
        <ul className="list-disc pl-5 space-y-2 font-medium">
          {(value?.items || []).map((it: string, i: number) => <li key={i}>{it}</li>)}
        </ul>
      </aside>
    ),
    expertQuote: ({ value }: any) => (
      <figure className="my-8 border-l-4 border-[#111] bg-gray-50 p-6 rounded-r-lg">
        <blockquote className="font-serif italic text-xl leading-relaxed">“{value?.quote}”</blockquote>
        {(value?.author || value?.role) && (
          <figcaption className="mt-3 font-mono text-xs uppercase text-gray-500">
            {value?.author}{value?.role ? ` — ${value.role}` : ''}
          </figcaption>
        )}
      </figure>
    ),
    ctaBanner: ({ value }: any) => (
      <div className="my-8 rounded-lg bg-[#111111] p-8 text-white text-center">
        <h4 className="font-serif text-2xl font-bold mb-2">{value?.title}</h4>
        {value?.description && <p className="text-white/70 mb-5">{value.description}</p>}
        <a href={safeHref(value?.buttonUrl)} rel="noopener noreferrer" className="inline-block bg-red-600 hover:bg-red-500 transition-colors px-6 py-3 rounded-full font-mono text-xs uppercase tracking-widest">
          {value?.buttonText || 'Xem thêm'}
        </a>
      </div>
    ),
    chartEmbed: ({ value }: any) => (
      <figure className="my-8 rounded-lg border border-gray-200 bg-white p-4">
        <div className="font-mono text-xs uppercase tracking-widest text-gray-500 mb-2">Biểu đồ: {value?.symbol}</div>
        <div className="h-[300px] w-full overflow-hidden rounded bg-gray-50">
          <iframe
            src={`https://www.tradingview.com/widgetembed/?symbol=${encodeURIComponent(value?.symbol || 'BTCUSD')}&interval=D&theme=light&style=1&locale=vi`}
            title={`Biểu đồ ${value?.symbol}`}
            loading="lazy"
            className="h-full w-full"
          />
        </div>
        {value?.caption && <figcaption className="mt-2 text-sm text-gray-500">{value.caption}</figcaption>}
      </figure>
    ),
    videoEmbed: ({ value }: any) => <YoutubeEmbed url={value?.url} caption={value?.caption} />,
    faqItem: ({ value }: any) => (
      <details className="group my-4 rounded-xl border border-gray-200 bg-gray-50/70 p-4 transition-colors open:bg-white open:shadow-sm">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium text-gray-900">
          <span className="flex items-center gap-2.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-red-100 text-xs font-bold text-red-600">Q</span>
            <span>{value?.question}</span>
          </span>
          <span className="text-gray-400 transition-transform group-open:rotate-180">▾</span>
        </summary>
        <div className="mt-3 flex gap-2.5 border-t border-gray-100 pt-3 text-base leading-relaxed text-gray-700">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-700">A</span>
          <p className="m-0">{value?.answer}</p>
        </div>
      </details>
    ),
    sourceAttribution: ({ value }: any) => (
      <aside className="mt-10 space-y-3">
        {value?.sourceName && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <span aria-hidden="true" className="text-lg">📰</span>
              <span className="text-sm font-medium text-gray-900">Nguồn tin gốc: {value.sourceName}</span>
            </div>
            {value?.sourceUrl && safeHref(value.sourceUrl) !== '#' && (
              <a
                href={safeHref(value.sourceUrl)}
                target="_blank"
                rel="nofollow noopener noreferrer"
                className="text-sm font-medium text-red-600 no-underline hover:underline"
              >
                Xem bài gốc ↗
              </a>
            )}
          </div>
        )}
        {value?.note && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/70 px-4 py-3 text-sm text-amber-900/85">
            <span aria-hidden="true" className="text-base">🛡️</span>
            <p className="m-0"><strong>Lưu ý biên tập:</strong> {value.note}</p>
          </div>
        )}
      </aside>
    ),
  },
};

export default function PortableArticleBody({ body }: { body: any[] }) {
  if (!body || body.length === 0) return null;
  return <PortableText value={body} components={components} />;
}
