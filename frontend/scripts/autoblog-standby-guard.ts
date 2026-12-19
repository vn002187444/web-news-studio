import type { SanityClient } from '@sanity/client';

/**
 * Standby Gap-Filler Guard for scripts/autoblog.ts (Wave 3).
 *
 * AutoSEO is the primary content pipeline. The legacy RSS autoblogger should
 * only act as a gap-filler: when AutoSEO has already published a fresh article
 * in a category within the gap window, the RSS run stands down for that category.
 *
 * Gating:
 * - WEBNEWS_AUTOBLOG_FALLBACK_ONLY !== 'false' (default ON): gap-filler mode.
 * - WEBNEWS_AUTOBLOG_FALLBACK_ONLY === 'false': legacy primary mode, always allow.
 *
 * Note: the canonical Sanity document type is `article` (see sanity/schemas/article.ts).
 * AutoSEO docs are identified by an `author` beginning with "AutoSEO"
 * (route default: "AutoSEO AI"), while RSS autoblog writes
 * "Ban Biên Tập News Studio" / "News Coordinator AI".
 */

const AUTOSEO_AUTHOR_PREFIX = 'autoseo';

export interface StandbyGuardResult {
  allowed: boolean;
  reason: string;
}

export function isFallbackOnlyMode(): boolean {
  return String(process.env.WEBNEWS_AUTOBLOG_FALLBACK_ONLY || 'true').toLowerCase() !== 'false';
}

function gapHours(): number {
  return Number(process.env.WEBNEWS_FALLBACK_GAP_HOURS || 18);
}

/**
 * Returns the set of categories where AutoSEO has published at least one article
 * within the gap window. In fallback-only mode the RSS loop skips these categories.
 *
 * Uses a single grouped GROQ query (one count per category) to avoid N round-trips.
 * Fails open: if Sanity cannot answer, returns an empty set so the RSS run continues.
 */
export async function fetchRecentlyActiveAutoSeoCategories(
  client: SanityClient,
  categories: string[],
  hours = gapHours()
): Promise<Set<string>> {
  const active = new Set<string>();
  const uniqueCats = Array.from(new Set((categories || []).filter(Boolean)));
  if (!isFallbackOnlyMode() || uniqueCats.length === 0) return active;

  const sinceIso = new Date(Date.now() - hours * 3600 * 1000).toISOString();
  const countsProjection = uniqueCats
    .map(
      (c) =>
        `"${c}": count(*[_type == "article" && category == "${c}" && publishedAt >= $since && defined(author) && string::startsWith(string::lower(author), $prefix)])`
    )
    .join(', ');

  try {
    const grouped: Record<string, number> = await client.fetch(
      `{ ${countsProjection} }`,
      { since: sinceIso, prefix: AUTOSEO_AUTHOR_PREFIX }
    );
    for (const cat of uniqueCats) {
      if ((grouped?.[cat] || 0) > 0) active.add(cat);
    }
  } catch (err) {
    console.warn('[standby-guard] Không kiểm tra được AutoSEO activity, cho phép chạy RSS:', err);
  }

  return active;
}

/**
 * Per-category guard kept for parity with the wave patch contract.
 * Prefer fetchRecentlyActiveAutoSeoCategories in the hot loop to avoid N queries.
 */
export async function shouldRunWebNewsAutoblog(
  client: SanityClient,
  category: string,
  hours = gapHours()
): Promise<StandbyGuardResult> {
  if (!isFallbackOnlyMode()) {
    return { allowed: true, reason: 'legacy_primary_override' };
  }

  const sinceIso = new Date(Date.now() - hours * 3600 * 1000).toISOString();
  try {
    const recentCount: number = await client.fetch(
      `count(*[_type == "article"
        && category == $category
        && publishedAt >= $since
        && defined(author)
        && string::startsWith(string::lower(author), $prefix)
      ])`,
      { category, since: sinceIso, prefix: AUTOSEO_AUTHOR_PREFIX }
    );
    if (recentCount > 0) {
      return { allowed: false, reason: `autoseo_active_within_${hours}h` };
    }
  } catch (err) {
    console.warn('[standby-guard] Lỗi truy vấn, fail-open cho category', category, err);
  }
  return { allowed: true, reason: 'gap_filler_triggered' };
}
