import assert from 'node:assert/strict';
import test from 'node:test';
import { filterAndFormatMessages, htmlToPlainText, parseSinceTimestamp } from './mail.utils.js';
import { mailRequestSchema, normalizeMailRequest } from './mail.schema.js';
import { buildLlmsTxt } from './llms-doc.js';
import { shouldServeSpaIndex } from '../../lib/http.js';

void test('htmlToPlainText strips tags, scripts, styles and decodes entities', () => {
    const html = `
        <html>
            <head><style>.a { color: red; }</style></head>
            <body>
                <div>Hello&nbsp;<b>User</b>!</div>
                <p>Your code is <code>482910</code> &amp; valid for 5m.</p>
                <script>alert(1)</script>
            </body>
        </html>
    `;
    const text = htmlToPlainText(html);
    assert.equal(text, 'Hello User!\n\nYour code is 482910 & valid for 5m.');
});

void test('filterAndFormatMessages filters by from, subject, since, match and strips html by default', () => {
    const messages = [
        {
            id: '1',
            from: 'noreply@github.com',
            subject: 'Your GitHub verification code',
            text: 'Truncated preview...',
            html: '<p>Your verification code is <strong>918273</strong>.</p>',
            date: '2026-12-02T10:00:00.000Z',
        },
        {
            id: '2',
            from: 'news@example.com',
            subject: 'Weekly digest',
            text: 'Hello world',
            html: '<p>Hello world</p>',
            date: '2026-12-02T08:00:00.000Z',
        },
    ];

    const result = filterAndFormatMessages(messages, {
        from: 'GitHub',
        subject: 'verification',
        since: '2026-12-02T09:00:00.000Z',
        match: '(\\d{6})',
    });

    assert.equal(result.length, 1);
    assert.equal(result[0].id, '1');
    assert.equal(result[0].matched, '918273');
    assert.equal(result[0].html, undefined);
    assert.match(result[0].text, /918273/);
});

void test('filterAndFormatMessages includes html and truncates text when requested', () => {
    const messages = [
        {
            id: '1',
            from: 'a@b.com',
            subject: 'Test',
            text: 'A'.repeat(200),
            html: '<p>Raw HTML</p>',
            date: '2026-12-02T10:00:00.000Z',
        },
    ];

    const result = filterAndFormatMessages(messages, {
        includeHtml: true,
        maxTextLength: 100,
    });

    assert.equal(result[0].html, '<p>Raw HTML</p>');
    assert.ok(result[0].text.startsWith('A'.repeat(100)));
    assert.ok(result[0].text.endsWith('...[truncated]'));
});

void test('parseSinceTimestamp supports unix seconds, ms, and ISO string', () => {
    assert.equal(parseSinceTimestamp(1700000000), 1700000000000);
    assert.equal(parseSinceTimestamp('1700000000000'), 1700000000000);
    assert.equal(parseSinceTimestamp('2026-12-02T00:00:00.000Z'), Date.parse('2026-12-02T00:00:00.000Z'));
    assert.equal(parseSinceTimestamp('not-a-date'), null);
});

void test('normalizeMailRequest handles aliases and defaults', () => {
    const parsed = mailRequestSchema.parse({
        auto: 'true',
        include_html: 'false',
        wait: '15',
        max_text_length: '500',
    });
    const normalized = normalizeMailRequest(parsed);

    assert.equal(normalized.auto, true);
    assert.equal(normalized.includeHtml, false);
    assert.equal(normalized.waitSeconds, 15);
    assert.equal(normalized.maxTextLength, 500);
    assert.equal(normalized.mailbox, 'inbox');
});

void test('buildLlmsTxt and SPA fallback handle docs paths properly', () => {
    const doc = buildLlmsTxt('https://mail.example.com');
    assert.match(doc, /https:\/\/mail\.example\.com\/openapi\.json/);
    assert.match(doc, /waitSeconds/);

    assert.equal(shouldServeSpaIndex({ method: 'GET', path: '/docs', accept: 'text/html' }), false);
    assert.equal(shouldServeSpaIndex({ method: 'GET', path: '/llms.txt', accept: 'text/plain' }), false);
    assert.equal(shouldServeSpaIndex({ method: 'GET', path: '/openapi.json', accept: '*/*' }), false);
});
