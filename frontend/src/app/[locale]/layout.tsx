import Header from "@/components/ui/Header";
import Footer from "@/components/ui/Footer";
import CommandPalette from "@/components/ui/CommandPalette";
import MobileBottomNav from "@/components/ui/MobileBottomNav";
import { SearchProvider } from "@/components/ui/SearchProvider";
import ClientDecorations from "@/components/ui/ClientDecorations";
import type { Metadata } from "next";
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
import { SITE_URL, SITE_NAME } from '@/lib/site';
import NextTopLoader from 'nextjs-toploader';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const other = locale === 'vi' ? 'en' : 'vi';
  return {
    metadataBase: new URL(SITE_URL),
    title: {
      default: 'News Studio | Nền Tảng Báo Chí Kỷ Nguyên Mới',
      template: '%s | News Studio',
    },
    description: 'Trải nghiệm tin tức đột phá với giao diện 3D và nội dung phân tích chuyên sâu được vận hành bởi AI.',
    icons: {
      icon: [{ url: '/icon.svg', type: 'image/svg+xml' }],
      apple: [{ url: '/apple-icon.png', sizes: '180x180', type: 'image/png' }],
    },
    alternates: {
      canonical: `/${locale}`,
      languages: {
        vi: '/vi',
        en: '/en',
        'x-default': '/vi',
      },
    },
    openGraph: {
      siteName: SITE_NAME,
      locale: locale === 'vi' ? 'vi_VN' : 'en_US',
      alternateLocale: [other === 'vi' ? 'vi_VN' : 'en_US'],
      type: 'website',
    },
    robots: locale === 'en' ? { index: false, follow: true } : { index: true, follow: true },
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

  return (
    <html
      lang={locale}
      className={`${inter.variable} ${playfair.variable} ${spaceMono.variable} font-sans h-full antialiased selection:bg-black selection:text-white`}
    >
      <head>
        {/* Google Analytics 4 */}
        <script async src="https://www.googletagmanager.com/gtag/js?id=G-QVWQEMDC8J" />
        <script
          dangerouslySetInnerHTML={{
            __html: `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-QVWQEMDC8J');`,
          }}
        />
        {/* Preload web manifest to prevent render-blocking discovery */}
        <link rel="preload" href="/manifest.webmanifest" as="fetch" crossOrigin="anonymous" />
        {/* Rút ngắn handshake tới host ảnh chính → cải thiện LCP (ảnh hero đã priority) */}
        <link rel="preconnect" href="https://images.unsplash.com" />
        <link rel="dns-prefetch" href="https://images.unsplash.com" />
        <link rel="preconnect" href="https://cdn.sanity.io" />
        <link rel="dns-prefetch" href="https://cdn.sanity.io" />
        <link rel="preconnect" href="https://vcdn1-thethao.vnecdn.net"  />
        <link rel="dns-prefetch" href="https://vcdn1-thethao.vnecdn.net" />
        <link rel="preconnect" href="https://vcdn1-giadinh.vnecdn.net"  />
        <link rel="dns-prefetch" href="https://vcdn1-giadinh.vnecdn.net" />
        <link rel="preconnect" href="https://vcdn1-vnexpress.vnecdn.net"  />
        <link rel="dns-prefetch" href="https://vcdn1-vnexpress.vnecdn.net" />
        <link rel="preconnect" href="https://s3-images.ctmedia.io"  />
        <link rel="dns-prefetch" href="https://s3-images.ctmedia.io" />
        <link rel="preconnect" href="https://cdn.i-scmp.com"  />
        <link rel="dns-prefetch" href="https://cdn.i-scmp.com" />
        <link rel="preconnect" href="https://vnecdn.net"  />
        <link rel="dns-prefetch" href="https://vnecdn.net" />
        <link rel="preconnect" href="https://cdn.mos.cms.futurecdn.net"  />
        <link rel="dns-prefetch" href="https://cdn.mos.cms.futurecdn.net" />
      </head>
      <body className="min-h-full flex flex-col bg-[#F4F4F0] text-[#111111] overflow-x-hidden w-full max-w-full">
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
