import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { markdownToBlocks } from './sanity';
import { normalizeBilingualTranslationInput, upsertEnglishSanityTwin } from './uapp-v21-bilingual-helper';

type AnyDoc = Record<string, any>;

function fakeClient() {
  const writes: AnyDoc[] = [];
  return {
    writes,
    client: {
      createOrReplace: async (doc: AnyDoc) => {
        writes.push(doc);
        return doc;
      },
    } as any,
  };
}

const baseParams = {
  baseSlug: 'openai-rai-tuyen-dung',
  category: 'tech',
  featuredImageUrl: 'https://s3.minds.io.vn/mstudio-media/news-studio/articles/abc.jpg',
  tags: ['ai', 'openai'],
  canonicalUrl: 'https://news.minds.io.vn/en/tech/openai-rai-tuyen-dung',
  markdownToBlocks,
};

describe('uapp-v21-bilingual-helper', () => {
  test('skips (returns null) when translations.en is missing or incomplete', async () => {
    const { client } = fakeClient();
    assert.strictEqual(
      await upsertEnglishSanityTwin({ ...baseParams, client, en: normalizeBilingualTranslationInput(undefined) as any }),
      null
    );
    assert.strictEqual(normalizeBilingualTranslationInput({ excerpt: 'only excerpt' }), null);
    assert.strictEqual(normalizeBilingualTranslationInput({ title: 'No content' }), null);
  });

  test('writes an isolated `_type: "post"` twin with a deterministic id (never `_type: "article"`)', async () => {
    const { client, writes } = fakeClient();
    const en = normalizeBilingualTranslationInput({
      title: 'OpenAI hires researchers',
      excerpt: 'Short summary',
      contentMarkdown: '## Body\n\nHello **world**.',
    });
    assert.ok(en);

    await upsertEnglishSanityTwin({ ...baseParams, client, en: en! });
    assert.strictEqual(writes.length, 1);

    const doc = writes[0];
    assert.strictEqual(doc._type, 'post');
    assert.strictEqual(doc.language, 'en');
    assert.match(doc._id, /^autoseo-en-[0-9a-f]{16}$/);
    assert.strictEqual(doc.slug.current, baseParams.baseSlug);
    assert.strictEqual(doc.mainImageUrl, baseParams.featuredImageUrl);
    assert.strictEqual(doc.canonicalUrl, baseParams.canonicalUrl);
    assert.ok(Array.isArray(doc.body) && doc.body.length > 0);

    // Same slug -> same id (createOrReplace stays idempotent), different slug -> different id.
    const again = fakeClient();
    await upsertEnglishSanityTwin({ ...baseParams, client: again.client, en: en! });
    assert.strictEqual(again.writes[0]._id, doc._id);

    const other = fakeClient();
    await upsertEnglishSanityTwin({
      ...baseParams,
      client: other.client,
      baseSlug: 'khac-slug',
      en: en!,
    });
    assert.notStrictEqual(other.writes[0]._id, doc._id);
  });

  test('prepends keyTakeaways and appends registered faqItem blocks', async () => {
    const { client, writes } = fakeClient();
    const en = normalizeBilingualTranslationInput({
      title: 'Title',
      contentMarkdown: 'Body paragraph.',
      keyTakeaways: ['point one', 'point two'],
      faqs: [{ question: 'Q1?', answer: 'A1' }],
    });
    assert.ok(en);
    en!.keyTakeaways = ['point one', 'point two'];
    en!.faqs = [{ question: 'Q1?', answer: 'A1' }];

    await upsertEnglishSanityTwin({ ...baseParams, client, en: en! });
    const body = writes[0].body as any[];
    assert.strictEqual(body[0]._type, 'keyTakeaways');
    assert.deepStrictEqual(body[0].items, ['point one', 'point two']);
    const faq = body.find((b) => b._type === 'faqItem');
    assert.ok(faq, 'expected registered faqItem block (not faqSection)');
    assert.strictEqual(faq.question, 'Q1?');
    assert.strictEqual(faq.answer, 'A1');
  });

  test('normalizeBilingualTranslationInput strips the redundant H1 and NFC-normalizes', () => {
    const en = normalizeBilingualTranslationInput({
      title: 'Café reopening',
      contentMarkdown: '# Café reopening\n\nContent here.',
      excerpt: 'Excerpt',
    });
    assert.ok(en);
    assert.ok(!en!.contentMarkdown.startsWith('#'), 'leading H1 repeating the title must be removed');
    assert.ok(en!.contentMarkdown.includes('Content here'));
    assert.strictEqual(en!.title, 'Café reopening'.normalize('NFC'));

    const kept = normalizeBilingualTranslationInput({
      title: 'Other title',
      contentMarkdown: '# Different heading\n\nContent here.',
    });
    assert.ok(kept!.contentMarkdown.startsWith('# Different heading'), 'unrelated H1 is preserved');
  });
});
