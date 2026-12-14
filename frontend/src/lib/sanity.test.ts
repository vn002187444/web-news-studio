import test from 'node:test';
import assert from 'node:assert';
import { markdownToBlocks, normalizePortableBody } from './sanity';
import { normalizeArticleMarkdown } from './site';

function sanitizeKeys(obj: any): any {
  if (Array.isArray(obj)) {
    return obj.map(sanitizeKeys);
  }
  if (obj && typeof obj === 'object') {
    const newObj: any = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === '_key' && typeof v === 'string') {
        if (v.startsWith('link-')) {
          newObj[k] = 'mocked-link-mark';
        } else {
          newObj[k] = 'mocked-key';
        }
      } else if (k === 'marks' && Array.isArray(v)) {
        newObj[k] = v.map((mark: any) =>
          (typeof mark === 'string' && mark.startsWith('link-')) ? 'mocked-link-mark' : sanitizeKeys(mark)
        );
      } else {
        newObj[k] = sanitizeKeys(v);
      }
    }
    return newObj;
  }
  return obj;
}

test('markdownToBlocks', async (t) => {
  await t.test('handles basic text', () => {
    const md = 'Hello world';
    const blocks = markdownToBlocks(md);
    const sanitized = sanitizeKeys(blocks);

    assert.deepStrictEqual(sanitized, [
      {
        _type: 'block',
        _key: 'mocked-key',
        style: 'normal',
        children: [
          {
            _type: 'span',
            _key: 'mocked-key',
            text: 'Hello world'
          }
        ],
        markDefs: []
      }
    ]);
  });

  await t.test('handles empty input', () => {
    assert.deepStrictEqual(markdownToBlocks(''), []);
    assert.deepStrictEqual(markdownToBlocks(null as any), []);
    assert.deepStrictEqual(markdownToBlocks('   \n  \n --- \n'), []);
  });

  await t.test('handles h2 and h3', () => {
    const md = '## Heading 2\n### Heading 3';
    const blocks = markdownToBlocks(md);
    const sanitized = sanitizeKeys(blocks);

    assert.deepStrictEqual(sanitized, [
      {
        _type: 'block',
        _key: 'mocked-key',
        style: 'h2',
        children: [
          {
            _type: 'span',
            _key: 'mocked-key',
            text: 'Heading 2'
          }
        ],
        markDefs: []
      },
      {
        _type: 'block',
        _key: 'mocked-key',
        style: 'h3',
        children: [
          {
            _type: 'span',
            _key: 'mocked-key',
            text: 'Heading 3'
          }
        ],
        markDefs: []
      }
    ]);
  });

  await t.test('handles unordered lists', () => {
    const md = '- Item 1\n* Item 2';
    const blocks = markdownToBlocks(md);
    const sanitized = sanitizeKeys(blocks);

    assert.deepStrictEqual(sanitized, [
      {
        _type: 'block',
        _key: 'mocked-key',
        style: 'normal',
        listItem: 'bullet',
        level: 1,
        children: [
          {
            _type: 'span',
            _key: 'mocked-key',
            text: 'Item 1'
          }
        ],
        markDefs: []
      },
      {
        _type: 'block',
        _key: 'mocked-key',
        style: 'normal',
        listItem: 'bullet',
        level: 1,
        children: [
          {
            _type: 'span',
            _key: 'mocked-key',
            text: 'Item 2'
          }
        ],
        markDefs: []
      }
    ]);
  });

  await t.test('handles ordered lists', () => {
    const md = '1. First\n2. Second';
    const blocks = markdownToBlocks(md);
    const sanitized = sanitizeKeys(blocks);

    assert.deepStrictEqual(sanitized, [
      {
        _type: 'block',
        _key: 'mocked-key',
        style: 'normal',
        children: [
          {
            _type: 'span',
            _key: 'mocked-key',
            text: 'First'
          }
        ],
        markDefs: []
      },
      {
        _type: 'block',
        _key: 'mocked-key',
        style: 'normal',
        children: [
          {
            _type: 'span',
            _key: 'mocked-key',
            text: 'Second'
          }
        ],
        markDefs: []
      }
    ]);
  });

  await t.test('handles links', () => {
    const md = 'Check out [Google](https://google.com) and [Bing](https://bing.com)';
    const blocks = markdownToBlocks(md);
    const sanitized = sanitizeKeys(blocks);

    assert.deepStrictEqual(sanitized, [
      {
        _type: 'block',
        _key: 'mocked-key',
        style: 'normal',
        children: [
          {
            _type: 'span',
            _key: 'mocked-key',
            text: 'Check out '
          },
          {
            _type: 'span',
            _key: 'mocked-key',
            text: 'Google',
            marks: ['mocked-link-mark']
          },
          {
            _type: 'span',
            _key: 'mocked-key',
            text: ' and '
          },
          {
            _type: 'span',
            _key: 'mocked-key',
            text: 'Bing',
            marks: ['mocked-link-mark']
          }
        ],
        markDefs: [
          {
            _type: 'link',
            _key: 'mocked-link-mark',
            href: 'https://google.com'
          },
          {
            _type: 'link',
            _key: 'mocked-link-mark',
            href: 'https://bing.com'
          }
        ]
      }
    ]);
  });

  await t.test('handles links in lists', () => {
    const md = '- Link: [Example](https://example.com)';
    const blocks = markdownToBlocks(md);
    const sanitized = sanitizeKeys(blocks);

    assert.deepStrictEqual(sanitized, [
      {
        _type: 'block',
        _key: 'mocked-key',
        style: 'normal',
        listItem: 'bullet',
        level: 1,
        children: [
          {
            _type: 'span',
            _key: 'mocked-key',
            text: 'Link: '
          },
          {
            _type: 'span',
            _key: 'mocked-key',
            text: 'Example',
            marks: ['mocked-link-mark']
          }
        ],
        markDefs: [
          {
            _type: 'link',
            _key: 'mocked-link-mark',
            href: 'https://example.com'
          }
        ]
      }
    ]);
  });

  await t.test('normalizes escaped unicode, fences, duplicated headings, Điểm chính, FAQ A-words, and leaked Meta Description', () => {
    const dirty = [
      '```markdown',
      '# Ti\\u00eau \\u0111\\u1ec1 b\\u00e0i vi\\u1ebft',
      '',
      '## Điểm chính',
      '- Ý đầu tiên',
      '- Ý thứ hai',
      '',
      '## H2: Bối cảnh',
      'Nội dung chính.',
      '',
      '## ## Câu hỏi thường gặp',
      '',
      '### ### 1. AI Agents là gì?',
      'AI Agents là trợ lý tự động.',
      '```',
      '',
      '---',
      '',
      '**Meta Description:** Tóm tắt bị rò rỉ.',
    ].join('\n');

    const cleaned = normalizeArticleMarkdown(dirty);
    assert.ok(!cleaned.includes('```'), 'should strip wrapper and stray fences');
    assert.ok(!cleaned.includes('\\u00ea'), 'should decode \\uXXXX escapes');
    assert.ok(!cleaned.includes('Meta Description'), 'should strip leaked Meta Description');

    const blocks: any[] = markdownToBlocks(dirty);
    assert.strictEqual(blocks[0].style, 'h2');
    assert.strictEqual(blocks[0].children[0].text, 'Tiêu đề bài viết');
    assert.strictEqual(blocks[1]._type, 'keyTakeaways');
    assert.deepStrictEqual(blocks[1].items, ['Ý đầu tiên', 'Ý thứ hai']);
    assert.strictEqual(blocks[2].style, 'h2');
    assert.strictEqual(blocks[2].children[0].text, 'Bối cảnh');
    const faq = blocks.find((b) => b._type === 'faqItem');
    assert.ok(faq, 'should emit faqItem');
    assert.strictEqual(faq.question, '1. AI Agents là gì?');
    assert.strictEqual(faq.answer, 'AI Agents là trợ lý tự động.');
  });

  await t.test('normalizePortableBody repairs single-block escaped markdown dump and dirty blocks', () => {
    const dumpBody: any[] = [
      {
        _type: 'block',
        _key: 'b1',
        style: 'normal',
        children: [
          {
            _type: 'span',
            _key: 's1',
            text: '# Apple c\\u00e1o bu\\u1ed9c OpenAI\\n\\n## \\u0110i\\u1ec3m ch\\u00ednh\\n- M\\u1ed9t\\n- Hai',
          },
        ],
      },
    ];
    const repaired: any[] = normalizePortableBody(dumpBody);
    assert.strictEqual(repaired[0].style, 'h2');
    assert.strictEqual(repaired[0].children[0].text, 'Apple cáo buộc OpenAI');
    assert.strictEqual(repaired[1]._type, 'keyTakeaways');
    assert.deepStrictEqual(repaired[1].items, ['Môt'.replace('ô', 'ộ'), 'Hai']);

    const dirtyBlocks: any[] = [
      { _type: 'block', _key: '1', style: 'normal', children: [{ _type: 'span', _key: 'a', text: '# Title' }] },
      { _type: 'block', _key: '2', style: 'h2', children: [{ _type: 'span', _key: 'b', text: 'H2: Section' }] },
      { _type: 'faqItem', _key: '3', question: '### Q: Why?', answer: 'Because. ```' },
      { _type: 'block', _key: '4', style: 'normal', children: [{ _type: 'span', _key: 'c', text: 'Meta Description:' }] },
      { _type: 'block', _key: '5', style: 'normal', children: [{ _type: 'span', _key: 'd', text: 'Leaked summary' }] },
    ];
    const sanitized = normalizePortableBody(dirtyBlocks) as any[];
    assert.strictEqual(sanitized.length, 3);
    assert.strictEqual(sanitized[0].style, 'h2');
    assert.strictEqual(sanitized[0].children[0].text, 'Title');
    assert.strictEqual(sanitized[1].children[0].text, 'Section');
    assert.strictEqual(sanitized[2].question, 'Why?');
    assert.strictEqual(sanitized[2].answer, 'Because.');
  });
});
