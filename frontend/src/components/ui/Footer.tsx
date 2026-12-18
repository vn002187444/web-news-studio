'use client';

import { useState } from 'react';
import { Link } from '@/i18n/routing';
import { useTranslations } from 'next-intl';

export default function Footer() {
  const t = useTranslations('Footer');
  const [copied, setCopied] = useState(false);

  const handleCopyRss = async () => {
    try {
      const rssUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}/api/feed`
          : '/api/feed';
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(rssUrl);
      }
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate(15);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <footer className="bg-black text-white py-16 px-6 relative z-10">
      <div className="max-w-[1600px] mx-auto grid grid-cols-1 md:grid-cols-4 gap-12">
        <div className="md:col-span-2">
          <h2 className="text-4xl font-bold uppercase tracking-tighter mb-4">
            News<span className="font-light italic text-red-500">Studio</span>
          </h2>
          <p className="text-white/60 max-w-sm mb-8 font-mono text-xs leading-relaxed">
            {t('tagline')}
          </p>
          <div className="max-w-sm">
            <p className="font-mono text-[11px] uppercase tracking-wider text-white/40 mb-3">
              {t('rss_heading')}
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <a
                href="/api/feed"
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-xs uppercase px-3.5 py-2 rounded-full bg-red-600 hover:bg-red-500 text-white transition-colors"
              >
                {t('rss_cta')}
              </a>
              <button
                type="button"
                onClick={handleCopyRss}
                className="font-mono text-xs uppercase px-3.5 py-2 rounded-full border border-white/20 hover:border-white/50 text-white/80 hover:text-white transition-colors"
              >
                {copied ? t('copied_rss') : t('copy_rss')}
              </button>
              <a
                href="/sitemap.md"
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-xs uppercase px-3.5 py-2 rounded-full border border-white/15 hover:border-white/40 text-white/60 hover:text-white transition-colors"
              >
                {t('sitemap_md_cta')}
              </a>
            </div>
          </div>
        </div>

        <div>
          <h3 className="font-mono text-xs uppercase text-white/40 mb-6">{t('categories_heading')}</h3>
          <ul className="flex flex-col gap-4 font-medium">
            <li><Link href="/world" className="hover:text-red-400 transition-colors">{t('cat_world')}</Link></li>
            <li><Link href="/tech" className="hover:text-red-400 transition-colors">{t('cat_tech')}</Link></li>
            <li><Link href="/blockchain" className="hover:text-red-400 transition-colors">{t('cat_blockchain')}</Link></li>
            <li><Link href="/game" className="hover:text-red-400 transition-colors">{t('cat_game')}</Link></li>
            <li><Link href="/finance" className="hover:text-red-400 transition-colors">{t('cat_finance')}</Link></li>
            <li><Link href="/sports" className="hover:text-red-400 transition-colors">{t('cat_sports')}</Link></li>
            <li><Link href="/entertainment" className="hover:text-red-400 transition-colors">{t('cat_entertainment')}</Link></li>
            <li><Link href="/education" className="hover:text-red-400 transition-colors">{t('cat_education')}</Link></li>
            <li><Link href="/science" className="hover:text-red-400 transition-colors">{t('cat_science')}</Link></li>
            <li><Link href="/lifestyle" className="hover:text-red-400 transition-colors">{t('cat_lifestyle')}</Link></li>
          </ul>
        </div>

        <div>
          <h3 className="font-mono text-xs uppercase text-white/40 mb-6">{t('info_heading')}</h3>
          <ul className="flex flex-col gap-4 font-medium">
            <li><Link href="/about" className="hover:text-red-400 transition-colors">{t('about')}</Link></li>
            <li><Link href="/editorial-guidelines" className="hover:text-red-400 transition-colors">{t('editorial_guidelines')}</Link></li>
            <li><Link href="/terms" className="hover:text-red-400 transition-colors">{t('terms')}</Link></li>
            <li><Link href="/privacy" className="hover:text-red-400 transition-colors">{t('privacy')}</Link></li>
            <li><Link href="/contact" className="hover:text-red-400 transition-colors">{t('contact')}</Link></li>
          </ul>
        </div>
      </div>

      <div className="max-w-[1600px] mx-auto mt-16 pt-8 border-t border-white/10 flex flex-col md:flex-row items-center justify-between font-mono text-[10px] uppercase text-white/30">
        <p>{t('copyright')}</p>
        <p>{t('footer_sub')}</p>
      </div>
    </footer>
  );
}
