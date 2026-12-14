import test from 'node:test';
import assert from 'node:assert/strict';
import {
  matchLegacyArticleSlug,
  lookupArticleCategory,
  resolveLegacyArticlePath,
} from './legacy-redirect';

test('matchLegacyArticleSlug matches /bai-viet, /blog, and localized variants', () => {
  assert.equal(matchLegacyArticleSlug('/bai-viet/my-article'), 'my-article');
  assert.equal(matchLegacyArticleSlug('/blog/my-article/'), 'my-article');
  assert.equal(matchLegacyArticleSlug('/vi/bai-viet/my-article'), 'my-article');
  assert.equal(matchLegacyArticleSlug('/vi/blog/my-article'), 'my-article');
  assert.equal(matchLegacyArticleSlug('/en/bai-viet/my-article'), 'my-article');
  assert.equal(matchLegacyArticleSlug('/vi/tech/my-article'), null);
  assert.equal(matchLegacyArticleSlug('/bai-viet'), null);
  assert.equal(matchLegacyArticleSlug('/blog'), null);
});

test('resolveLegacyArticlePath resolves Sanity category and preserves query string', async () => {
  const mockFetch = async () =>
    new Response(JSON.stringify({ result: 'finance' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  const target = await resolveLegacyArticlePath(
    '/bai-viet/custom-sanity-slug-1',
    '?ref=fb',
    mockFetch as typeof fetch
  );
  assert.equal(target, '/vi/finance/custom-sanity-slug-1?ref=fb');
});

test('lookupArticleCategory falls back to local posts-index.json when Sanity fails', async () => {
  const failingFetch = async () => {
    throw new Error('network timeout');
  };
  const cat = await lookupArticleCategory(
    'bi-an-trong-gta-6-va-cac-tinh-nang-an-ban-can-biet',
    failingFetch as typeof fetch
  );
  assert.equal(cat, 'lifestyle');
});

test('lookupArticleCategory sanitizes invalid categories and never loops', async () => {
  const badCategoryFetch = async () =>
    new Response(JSON.stringify({ result: 'bai-viet' }), { status: 200 });
  const cat = await lookupArticleCategory(
    'unknown-slug-that-returns-bad-category',
    badCategoryFetch as typeof fetch
  );
  assert.equal(cat, 'tech');
});
