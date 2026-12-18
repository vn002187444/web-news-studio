import Header from "@/components/ui/Header";
import Footer from "@/components/ui/Footer";
import CommandPalette from "@/components/ui/CommandPalette";
import MobileBottomNav from "@/components/ui/MobileBottomNav";
import { SearchProvider } from "@/components/ui/SearchProvider";
import ClientDecorations from "@/components/ui/ClientDecorations";
import type { Metadata } from "next";
import Script from "next/script";
// @ts-ignore -- next/font/google named exports are resolved by Next.js build; types missing in this install layout
import { Inter, Playfair_Display, Space_Mono } from "next/font/google";
import "../globals.css";

const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin", "vietnamese"],
  display: 'swap',
});

const playfair = Playfair_Display({
  variable: "--font-serif",
  subsets: ["latin", "vietnamese"],
  style: ['normal', 'italic'],
  display: 'swap',
});

const spaceMono = Space_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  weight: ["400", "700"],
  display: 'swap',
  preload: false,
});

import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';
import { setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { routing } from '@/i18n/routing';
import { SITE_URL, SITE_NAME, escapeJsonLd } from '@/lib/site';
import NextTopLoader from 'nextjs-toploader';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const isEn = locale === 'en';
  const other = isEn ? 'vi' : 'en';
  const defaultTitle = isEn
    ? 'News Studio | Next-Gen AI Journalism Platform'
    : 'News Studio | Nền Tảng Báo Chí Kỷ Nguyên Mới';
  const defaultDescription = isEn
    ? 'Experience next-generation multi-dimensional news with deep AI-powered analysis across tech, markets, and global affairs.'
    : 'Trải nghiệm tin tức đột phá với giao diện 3D và nội dung phân tích chuyên sâu được vận hành bởi AI.';
  const ogImageUrl = `${SITE_URL}/api/og?title=${encodeURIComponent(SITE_NAME)}&category=${encodeURIComponent(isEn ? 'NEWS' : 'TIN TỨC')}`;

  return {
    metadataBase: new URL(SITE_URL),
    title: {
      default: defaultTitle,
      template: '%s | News Studio',
    },
    description: defaultDescription,
    icons: {
      icon: [{ url: '/icon.svg', type: 'image/svg+xml' }],
      apple: [{ url: '/apple-icon.png', sizes: '180x180', type: 'image/png' }],
    },
    alternates: {
      canonical: `/${locale}`,
      languages: {
        vi: '/vi',
        'x-default': '/vi',
      },
    },
    openGraph: {
      title: defaultTitle,
      description: defaultDescription,
      url: `${SITE_URL}/${locale}`,
      siteName: SITE_NAME,
      locale: isEn ? 'en_US' : 'vi_VN',
      alternateLocale: [other === 'vi' ? 'vi_VN' : 'en_US'],
      type: 'website',
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: defaultTitle,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: defaultTitle,
      description: defaultDescription,
      images: [ogImageUrl],
    },
    robots: isEn ? { index: false, follow: true } : { index: true, follow: true },
  };
}

// Prerender tĩnh locale cho Cloudflare Pages (không fs ở runtime)
export function generateStaticParams() {
  return [{ locale: 'vi' }, { locale: 'en' }];
}

export default async function RootLayout({ children, params }: Readonly<{ children: React.ReactNode, params: Promise<{ locale: string }> }>) {
  const { locale } = await params;
  
  // Ensure that the incoming `locale` is valid
  if (!routing.locales.includes(locale as any)) {
    notFound();
  }
  setRequestLocale(locale);
 
  // Providing all messages to the client
  // side is the easiest way to get started
  const messages = await getMessages();
  const siteJsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${SITE_URL}/#organization`,
        name: SITE_NAME,
        url: SITE_URL,
        logo: {
          '@type': 'ImageObject',
          url: `${SITE_URL}/icon-512x512.png`,
        },
      },
      {
        '@type': 'WebSite',
        '@id': `${SITE_URL}/#website`,
        url: `${SITE_URL}/${locale}`,
        name: SITE_NAME,
        inLanguage: locale === 'en' ? 'en-US' : 'vi-VN',
        publisher: { '@id': `${SITE_URL}/#organization` },
      },
    ],
  };

  return (
    <html
      lang={locale}
      className={`${inter.variable} ${playfair.variable} ${spaceMono.variable} font-sans h-full antialiased selection:bg-black selection:text-white`}
    >
      <head>
        {/* Chỉ giữ tối đa 3 preconnect thiết yếu để không lãng phí TLS handshake khi tải LCP */}
        <link rel="preconnect" href="https://cdn.sanity.io" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://autoseo.minds.io.vn" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://images.unsplash.com" crossOrigin="anonymous" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: escapeJsonLd(JSON.stringify(siteJsonLd)) }}
        />
      </head>
      <body className="min-h-full flex flex-col bg-[#F4F4F0] text-[#111111] overflow-x-hidden w-full max-w-full">
        <Script
          src="https://www.googletagmanager.com/gtag/js?id=G-QVWQEMDC8J"
          strategy="afterInteractive"
        />
        <Script id="ga4-init" strategy="afterInteractive">
          {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-QVWQEMDC8J');`}
        </Script>
        <NextTopLoader 
          color="#DC2626"
          initialPosition={0.08}
          crawlSpeed={200}
          height={3}
          crawl={true}
          showSpinner={false}
          easing="ease"
          speed={200}
          shadow="0 0 12px rgba(220,38,38,0.9)"
          zIndex={99999}
        />
        <NextIntlClientProvider messages={messages}>
          <ClientDecorations>
            <SearchProvider>
              <Header />
              <CommandPalette />
              <main className="flex-grow mb-16 md:mb-0 w-full overflow-x-hidden">
                {children}
              </main>
              <Footer />
              <MobileBottomNav />
            </SearchProvider>
          </ClientDecorations>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
