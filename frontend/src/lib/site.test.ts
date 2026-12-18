import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { absoluteUrl, SITE_URL, escapeJsonLd, toSlug, smartTruncate, formatNewsSeoTitle, getCategoryLabel, isHotlinkBlockedHost, resolveOgImageUrl } from './site';

test('absoluteUrl utility', async (t) => {
  await t.test('prepends SITE_URL to paths starting with /', () => {
    const path = '/about';
    const expected = `${SITE_URL}${path}`;
    const result = absoluteUrl(path);
    assert.strictEqual(result, expected);
  });

  await t.test('prepends SITE_URL and / to paths not starting with /', () => {
    const path = 'contact';
    const expected = `${SITE_URL}/${path}`;
    const result = absoluteUrl(path);
    assert.strictEqual(result, expected);
  });

  await t.test('handles empty path correctly', () => {
    const path = '';
    const expected = `${SITE_URL}/`;
    const result = absoluteUrl(path);
    assert.strictEqual(result, expected);
  });

  await t.test('does not prefix already-absolute http/https URLs', () => {
    const httpsUrl = 'https://images.unsplash.com/photo-1558494949-ef010cbdcc31?auto=format&fit=crop&w=1400&q=80';
    const httpUrl = 'http://cdn.example.com/cover.jpg';
    assert.strictEqual(absoluteUrl(httpsUrl), httpsUrl);
    assert.strictEqual(absoluteUrl(`  ${httpsUrl}  `), httpsUrl);
    assert.strictEqual(absoluteUrl(httpUrl), httpUrl);
    assert.strictEqual(absoluteUrl('//cdn.example.com/img.png'), 'https://cdn.example.com/img.png');
  });
});

test('getCategoryLabel utility', () => {
  assert.strictEqual(getCategoryLabel('tech', 'vi'), 'Công Nghệ');
  assert.strictEqual(getCategoryLabel('tech', 'en'), 'Tech');
  assert.strictEqual(getCategoryLabel('blockchain', 'vi'), 'Blockchain');
  assert.strictEqual(getCategoryLabel('unknown', 'vi'), 'unknown');
});

describe('escapeJsonLd', () => {
  test('returns the same string if there are no special characters', () => {
    const input = '{"name": "John Doe", "job": "Software Engineer"}';
    assert.strictEqual(escapeJsonLd(input), input);
  });

  test('handles empty strings', () => {
    assert.strictEqual(escapeJsonLd(''), '');
  });

  test('escapes <, >, and & characters properly', () => {
    const input = '<script>alert("XSS") & "eval"</script>';
    const expected = '\\u003cscript\\u003ealert("XSS") \\u0026 "eval"\\u003c/script\\u003e';
    assert.strictEqual(escapeJsonLd(input), expected);
  });

  test('handles multiple consecutive special characters', () => {
    const input = '<<>>&&';
    const expected = '\\u003c\\u003c\\u003e\\u003e\\u0026\\u0026';
    assert.strictEqual(escapeJsonLd(input), expected);
  });

  test('safely escapes realistic JSON-LD payload containing malicious sequences', () => {
    const jsonLdPayload = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Article",
      "headline": "Safe Title <!-- <script>alert(1)</script> -->",
      "description": "A description containing & special > characters <."
    });
    const expected = jsonLdPayload
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026');

    assert.strictEqual(escapeJsonLd(jsonLdPayload), expected);
  });
});
describe('toSlug', () => {
  test('should convert normal strings to lowercase with hyphens', () => {
    assert.strictEqual(toSlug('Hello World'), 'hello-world');
    assert.strictEqual(toSlug('Foo Bar Baz'), 'foo-bar-baz');
  });

  test('should remove diacritics and handle accented characters', () => {
    assert.strictEqual(toSlug('café'), 'cafe');
    assert.strictEqual(toSlug('Tiếng Việt'), 'tieng-viet');

    assert.strictEqual(toSlug('Đường'), 'duong');
  });

  test('should replace special characters with hyphens', () => {
    assert.strictEqual(toSlug('hello @ world'), 'hello-world');
    assert.strictEqual(toSlug('what%is&this'), 'what-is-this');
  });

  test('should remove leading and trailing hyphens', () => {
    assert.strictEqual(toSlug('---hello-world---'), 'hello-world');
    assert.strictEqual(toSlug('  foo bar  '), 'foo-bar');
  });

  test('should slice the result to a maximum of 80 characters', () => {
    const longString = 'a'.repeat(100);
    assert.strictEqual(toSlug(longString), 'a'.repeat(80));
    assert.strictEqual(toSlug(longString).length, 80);

    const trickyString = 'a'.repeat(79) + '-' + 'b'.repeat(20);
    assert.strictEqual(toSlug(trickyString), 'a'.repeat(79));

    const multiWord = 'anthropic-tam-dung-hop-tac-mercor-sau-vu-hack-du-lieu-nghiem-trong-nhat-nam-2026-nay';
    const slugged = toSlug(multiWord);
    assert.ok(slugged.length <= 80);
    assert.ok(!slugged.endsWith('-'));
    assert.strictEqual(slugged, 'anthropic-tam-dung-hop-tac-mercor-sau-vu-hack-du-lieu-nghiem-trong-nhat-nam');
  });

  test('should handle complex mixed inputs', () => {
    assert.strictEqual(toSlug('  The Quick, Bờ Râu! Fox Cầm $100% Đi Bộ???  '), 'the-quick-bo-rau-fox-cam-100-di-bo');
  });
});

describe('smartTruncate', () => {
  test('returns empty string for falsy input', () => {
    assert.strictEqual(smartTruncate(null), '');
    assert.strictEqual(smartTruncate(undefined), '');
    assert.strictEqual(smartTruncate(''), '');
  });

  test('returns original string if length is less than or equal to maxLength', () => {
    const text = 'This is a short text.';
    assert.strictEqual(smartTruncate(text, 50), text);
  });

  test('truncates at nearest space and appends ellipsis', () => {
    const text = 'This is a long text that needs to be truncated.';
    assert.strictEqual(smartTruncate(text, 20), 'This is a long text...');
  });

  test('truncates at nearest punctuation and appends ellipsis', () => {
    const text = 'This is a text. It has punctuation.';
    assert.strictEqual(smartTruncate(text, 16), 'This is a text...');
  });

  test('falls back to hard truncate if no space or punctuation found', () => {
    const text = 'Thisisalongtextwithoutspacesorpunctuation';
    assert.strictEqual(smartTruncate(text, 10), 'Thisisalon...');
  });
});

describe('formatNewsSeoTitle', () => {
  test('appends brand suffix when total stays <= 60 chars', () => {
    const res = formatNewsSeoTitle('Chip AI mới tăng tốc độ suy luận', 'News Studio', 60);
    assert.strictEqual(res.absoluteTitle, 'Chip AI mới tăng tốc độ suy luận | News Studio');
    assert.ok(res.absoluteTitle.length <= 60);
  });

  test('omits brand suffix when headline already fits 47..60 chars', () => {
    const headline = 'OpenAI ra mắt mô hình suy luận thế hệ mới cho doanh nghiệp';
    const res = formatNewsSeoTitle(headline, 'News Studio', 60);
    assert.strictEqual(res.absoluteTitle, headline);
    assert.ok(res.absoluteTitle.length <= 60);
  });

  test('truncates long headlines cleanly on word boundary <= 60 chars', () => {
    const headline =
      'AI Agent tự hành trong doanh nghiệp 2026: Từ trợ lý hỏi đáp sang thực thi quy trình | News Studio';
    const res = formatNewsSeoTitle(headline, 'News Studio', 60);
    assert.ok(res.absoluteTitle.length <= 60);
    assert.strictEqual(
      res.absoluteTitle,
      'AI Agent tự hành trong doanh nghiệp 2026: Từ trợ lý hỏi đáp'
    );
  });
});

describe('hotlink & og:image resilience', () => {
  test('detects hotlink-blocked VnExpress CDN hosts', () => {
    assert.strictEqual(isHotlinkBlockedHost('https://i1-vnexpress.vnecdn.net/2026/12/17/img.jpg'), true);
    assert.strictEqual(isHotlinkBlockedHost('https://vcdn1-vnexpress.vnecdn.net/2026/12/18/wm31.jpg'), true);
    assert.strictEqual(isHotlinkBlockedHost('https://cdn.sanity.io/images/cb3cdnq7/production/a.jpg'), false);
    assert.strictEqual(isHotlinkBlockedHost('/icon-512x512.png'), false);
  });

  test('falls back to /api/og when thumbnail is hotlink-blocked or empty', () => {
    const og = resolveOgImageUrl('https://i1-vnexpress.vnecdn.net/2026/12/17/img.jpg', 'Dell 14s', 'tech');
    assert.ok(og.startsWith(`${SITE_URL}/api/og?`));
    assert.ok(og.includes('title=Dell+14s'));

    const safe = resolveOgImageUrl('https://cdn.sanity.io/images/cb3cdnq7/production/a.jpg', 'Test', 'tech');
    assert.strictEqual(safe, 'https://cdn.sanity.io/images/cb3cdnq7/production/a.jpg');
  });
});
