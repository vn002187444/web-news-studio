'use client';

import dynamic from 'next/dynamic';
import React, { ReactNode } from 'react';
import SmoothScrollProvider from './SmoothScrollProvider';

// Heavy, purely decorative client-only components: safe to skip SSR.
const HomepagePreloader = dynamic(
  () => import('@/components/ui/HomepagePreloader'),
  { ssr: false }
);

const CustomCursor = dynamic(
  () => import('@/components/ui/CustomCursor'),
  { ssr: false }
);

/**
 * IMPORTANT (SEO): children must NEVER be wrapped in a `ssr: false` component.
 * That makes the whole page bail out to client-side rendering, so crawlers get an
 * empty HTML shell (0 <h1>, no article body) and notFound() still answers 200.
 * SmoothScrollProvider is a regular client component: it SSR-renders children and
 * only mounts Lenis after hydration.
 */
export default function ClientDecorations({ children }: { children: ReactNode }) {
  return (
    <>
      <HomepagePreloader />
      <CustomCursor />
      <SmoothScrollProvider>{children}</SmoothScrollProvider>
    </>
  );
}
