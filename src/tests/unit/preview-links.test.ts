import assert from 'node:assert/strict';
import test from 'node:test';
import { collectPreviewLinks, findPreviewLinkAt, previewLinkMenuLabel, previewLinksCopyText } from '../../core/preview-links.js';

test('preview links preserve order and remove duplicates', () => {
  const links = collectPreviewLinks(
    'Read [Sunnah.com](https://sunnah.com/muslim:346 "Sahih Muslim") or '
      + 'https://example.com/x, and <https://quran.com/2/255>.\n'
      + 'Repeated [Sunnah](https://sunnah.com/muslim:346).',
  );
  assert.deepEqual(links, [
    { label: 'Sunnah.com', url: 'https://sunnah.com/muslim:346' },
    { label: 'https://example.com/x', url: 'https://example.com/x' },
    { label: 'https://quran.com/2/255', url: 'https://quran.com/2/255' },
  ]);
});

test('preview link copy text uses one URL per line', () => {
  assert.equal(
    previewLinksCopyText([
      { label: 'Sunnah', url: 'https://sunnah.com/muslim:346' },
      { label: 'Quran', url: 'https://quran.com/2/255' },
    ]),
    'https://sunnah.com/muslim:346\nhttps://quran.com/2/255',
  );
});

test('preview link menu labels identify the destination', () => {
  assert.equal(
    previewLinkMenuLabel({ label: 'Sunnah.com', url: 'https://sunnah.com/muslim:346' }),
    'Copy link: Sunnah.com (https://sunnah.com/muslim:346)',
  );
  assert.equal(
    previewLinkMenuLabel({ label: '', url: 'https://example.com' }),
    'Copy link: https://example.com',
  );
});

test('raw preview links are found at the caret offset', () => {
  const markdown = 'Read [Sunnah](https://sunnah.com/muslim:346) or https://example.com/x.';
  const labelOffset = markdown.indexOf('Sunnah');
  const sunnahOffset = markdown.indexOf('sunnah.com');
  const bareOffset = markdown.indexOf('example.com');
  assert.equal(findPreviewLinkAt(markdown, labelOffset)?.url, 'https://sunnah.com/muslim:346');
  assert.equal(findPreviewLinkAt(markdown, sunnahOffset)?.url, 'https://sunnah.com/muslim:346');
  assert.equal(findPreviewLinkAt(markdown, bareOffset)?.url, 'https://example.com/x');
  assert.equal(findPreviewLinkAt(markdown, 0), undefined);
});

test('preview link hit testing uses a half-open endpoint', () => {
  const markdown = 'Read [Sunnah](https://sunnah.com/muslim:346) or https://example.com/x.';
  const linkEnd = markdown.indexOf(')') + 1;
  const bareEnd = markdown.indexOf('x.') + 1;
  assert.equal(findPreviewLinkAt(markdown, linkEnd - 1)?.url, 'https://sunnah.com/muslim:346');
  assert.equal(findPreviewLinkAt(markdown, linkEnd), undefined);
  assert.equal(findPreviewLinkAt(markdown, bareEnd - 1)?.url, 'https://example.com/x');
  assert.equal(findPreviewLinkAt(markdown, bareEnd), undefined);
});

test('preview links ignore bare URLs inside Markdown images', () => {
  const markdown = '![alt](https://example.com/image.png) and [link](https://example.com/page)';
  assert.deepEqual(collectPreviewLinks(markdown), [{ label: 'link', url: 'https://example.com/page' }]);
  assert.equal(findPreviewLinkAt(markdown, markdown.indexOf('image.png')), undefined);
});
