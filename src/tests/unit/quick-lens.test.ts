import assert from 'node:assert/strict';
import test from 'node:test';
import type { CollectionDefinition } from '../../domain/models';
import { COMMAND_DEFINITIONS } from '../../core/commands';
import {
  DEFAULT_QUICK_LENS_STYLE,
  isQuickLensActive,
  isQuickLensAction,
  isQuickLensAvailable,
  isQuickLensModifier,
  quickLensEffectiveAction,
  quickLensHighlightAppearance,
  quickLensHidesAction,
  quickLensModifierMatches,
  quickLensReferenceLabel,
  quickLensSegmentSpans,
  quickLensSpanAt,
  quickLensTooltip,
  quickLensSpansForLine,
} from '../../core/quick-lens';
import { getDefaultReferenceMatcherConfig } from '../../core/reference-matcher';
import { planSelectionInsertion, scanSelectedReferences, selectedReferenceIdentity } from '../../parsing/selection-references';
import { DEFAULT_SETTINGS, migrateSettings } from '../../settings/model';

const collections: readonly CollectionDefinition[] = [
  { id: 'bukhari', name: 'Sahih Al-Bukhari', providerId: 'test' },
  { id: 'nasai', name: "Sunan An-Nasa'i", providerId: 'test' },
];

test('Quick Lens settings defaults, validation, and option combinations', () => {
  assert.equal(DEFAULT_SETTINGS.quickLensEnabled, true);
  assert.equal(DEFAULT_SETTINGS.quickLensHoverPreview, true);
  assert.equal(DEFAULT_SETTINGS.quickLensModifier, 'ctrl');
  assert.equal(DEFAULT_SETTINGS.quickLensAction, 'preview');
  assert.equal(migrateSettings({ quickLensEnabled: false }).quickLensEnabled, false);
  assert.equal(migrateSettings({ quickLensEnabled: 'bad' }).quickLensEnabled, true);
  assert.equal(migrateSettings({ quickLensHoverPreview: false }).quickLensHoverPreview, false);
  assert.equal(migrateSettings({ quickLensHoverPreview: 'bad' }).quickLensHoverPreview, true);
  assert.equal(migrateSettings({ quickLensModifier: 'bogus', quickLensAction: 'bogus' }).quickLensModifier, 'ctrl');
  assert.equal(migrateSettings({ quickLensModifier: 'bogus', quickLensAction: 'bogus' }).quickLensAction, 'preview');
  assert.equal(migrateSettings({ quickLensModifier: 'ctrl+alt', quickLensAction: 'insert' }).quickLensModifier, 'alt+ctrl');
  assert.equal(migrateSettings({ quickLensModifier: 'toggled-command' }).quickLensModifier, 'toggled-command');
  assert.equal(migrateSettings({ quickLensModifier: 'ctrl+alt', quickLensAction: 'insert' }).quickLensAction, 'insert');
  for (const modifier of ['toggled-command', 'ctrl', 'alt', 'alt+ctrl']) assert.equal(isQuickLensModifier(modifier), true);
  for (const action of ['preview', 'insert']) assert.equal(isQuickLensAction(action), true);
  assert.equal(isQuickLensModifier('other'), false);
  assert.equal(isQuickLensAction('other'), false);
  assert.ok(COMMAND_DEFINITIONS.some(command => command.id === 'toggle-quick-lens' && command.name === 'Quick Lens: Toggle Quick Lens Lookup' && command.defaultEnabled));
});

test('Quick Lens hides Action for Only by command and Alt + Ctrl and uses Preview', () => {
  assert.equal(quickLensHidesAction('alt+ctrl'), true);
  assert.equal(quickLensHidesAction('toggled-command'), true);
  assert.equal(quickLensHidesAction('ctrl'), false);
  assert.equal(quickLensHidesAction('alt'), false);
  assert.equal(quickLensEffectiveAction('ctrl', 'insert'), 'insert');
  assert.equal(quickLensEffectiveAction('alt', 'preview'), 'preview');
  assert.equal(quickLensEffectiveAction('alt+ctrl', 'insert'), 'preview');
  assert.equal(quickLensEffectiveAction('toggled-command', 'insert'), 'preview');
});

test('Quick Lens availability keeps the settings toggle separate from the persistent command', () => {
  assert.equal(isQuickLensAvailable(true, false), true);
  assert.equal(isQuickLensAvailable(false, true), true);
  assert.equal(isQuickLensAvailable(true, true), true);
  assert.equal(isQuickLensAvailable(false, false), false);
});

test('Quick Lens modifier matching supports all ctrl/alt combinations and toggled command', () => {
  assert.equal(quickLensModifierMatches('ctrl', { ctrlKey: true }), true);
  assert.equal(quickLensModifierMatches('ctrl', { ctrlKey: true, altKey: true }), true);
  assert.equal(quickLensModifierMatches('alt', { altKey: true }), true);
  assert.equal(quickLensModifierMatches('alt', { ctrlKey: true }), false);
  assert.equal(quickLensModifierMatches('alt+ctrl', { ctrlKey: true, altKey: true }), true);
  assert.equal(quickLensModifierMatches('alt+ctrl', { ctrlKey: true }), false);
  assert.equal(quickLensModifierMatches('toggled-command', { ctrlKey: true, altKey: true }), false);
  assert.equal(isQuickLensActive('ctrl', { ctrlKey: true }, false), true);
  assert.equal(isQuickLensActive('ctrl', {}, false), false);
  assert.equal(isQuickLensActive('alt', { altKey: true }, false), true);
  assert.equal(isQuickLensActive('alt+ctrl', { ctrlKey: true, altKey: true }, false), true);
  assert.equal(isQuickLensActive('toggled-command', {}, false), false);
  assert.equal(isQuickLensActive('toggled-command', {}, true), true);
  assert.equal(isQuickLensActive('ctrl', {}, false), false);
  assert.equal(isQuickLensActive('ctrl', {}, true), true);
});

test('Quick Lens underline spans match the requested surrounding-space examples', () => {
  const first = 'hello this is a test [1:1] to see if this is working';
  const firstSpans = quickLensSpansForLine(first, collections);
  assert.equal(firstSpans.length, 1);
  assert.equal(first.slice(firstSpans[0]!.start, firstSpans[0]!.end), ' [1:1] ');

  const second = 'hello this is a test [2:2] [1:1] to see if this is working';
  const secondSpans = quickLensSpansForLine(second, collections);
  assert.deepEqual(secondSpans.map(span => second.slice(span.start, span.end)), [' [2:2]', ' [1:1] ']);
  assert.equal(secondSpans[0]!.end, secondSpans[1]!.start);

  const leading = '[1:1] ';
  const leadingSpans = quickLensSpansForLine(leading, collections);
  assert.equal(leadingSpans.length, 1);
  assert.equal(leading.slice(leadingSpans[0]!.start, leadingSpans[0]!.end), '[1:1] ');

  const trailingText = 'Testing [1:1]';
  const trailingSpans = quickLensSpansForLine(trailingText, collections);
  assert.equal(trailingSpans.length, 1);
  assert.equal(trailingText.slice(trailingSpans[0]!.start, trailingSpans[0]!.end), ' [1:1]');
});

test('Quick Lens does not decorate references inside Markdown links', () => {
  assert.deepEqual(quickLensSpansForLine('[1:1](link.com)', collections), []);
  assert.deepEqual(quickLensSpansForLine('![1:1](image.png)', collections), []);
  assert.deepEqual(quickLensSpansForLine('[1:1][ref]', collections), []);
  assert.deepEqual(quickLensSpansForLine('see [1:1](link.com) or 2:2', collections).map(span => span.token.raw), ['2:2']);
  const spaced = quickLensSpansForLine('[1:1] (whatever goes here)', collections);
  assert.equal(spaced.length, 1);
  assert.equal(spaced[0]?.token.raw, '1:1');
  assert.equal('[1:1] (whatever goes here)'.slice(spaced[0]!.start, spaced[0]!.end), '[1:1] ');
});

test('Quick Lens does not decorate references inside bare URLs or autolinks', () => {
  assert.deepEqual(quickLensSpansForLine('see https://example.com/2:2 now', collections), []);
  assert.deepEqual(quickLensSpansForLine('see <https://quran.com/2:255> now', collections), []);
  assert.deepEqual(
    quickLensSpansForLine('see https://example.com/2:2 and bkr:1', collections).map(span => span.token.raw),
    ['bkr:1'],
  );
});

test('Quick Lens extends at most two surrounding spaces and never underlines text', () => {
  const text = 'before   [1:1]   after';
  const spans = quickLensSpansForLine(text, collections);
  assert.equal(spans.length, 1);
  assert.equal(text.slice(spans[0]!.start, spans[0]!.end), '  [1:1]  ');
  assert.equal(text.includes('before'), true);
  assert.equal(text.slice(spans[0]!.start, spans[0]!.end).includes('before'), false);
  assert.equal(text.slice(spans[0]!.start, spans[0]!.end).includes('after'), false);
  assert.equal(quickLensSpanAt(spans, spans[0]!.start, text.length)?.token.raw, '1:1');
  assert.equal(quickLensSpanAt(spans, 0, text.length), null);
});

test('Quick Lens uses the same selected-reference engine for Quran and Hadith references', () => {
  const line = 'Read [1:1], bkr:2, nsi:3, and nisa:4-5.';
  const tokens = scanSelectedReferences(line, collections);
  const spans = quickLensSpansForLine(line, collections);
  assert.equal(spans.length, tokens.length);
  assert.deepEqual(spans.map(span => span.token), tokens);
  assert.deepEqual(spans.map(span => span.token.references), tokens.map(token => token.references));
  assert.deepEqual(spans.map(span => line.slice(span.start, span.end)), [' [1:1]', ' bkr:2', ' nsi:3', ' nisa:4-5']);
});

test('Quick Lens maps ranges split across adjacent reading text segments', () => {
  const segments = ['Read Bqr', ':2-', '30', ' now'];
  const pieces = quickLensSegmentSpans(segments, collections);
  assert.deepEqual(pieces.map(piece => ({
    segment: piece.segmentIndex,
    start: piece.start,
    end: piece.end,
    text: segments[piece.segmentIndex]!.slice(piece.start, piece.end),
  })), [
    { segment: 0, start: 4, end: 8, text: ' Bqr' },
    { segment: 1, start: 0, end: 3, text: ':2-' },
    { segment: 2, start: 0, end: 2, text: '30' },
    { segment: 3, start: 0, end: 1, text: ' ' },
  ]);
  assert.equal(pieces.every(piece => piece.token.references[0]?.kind === 'quran'), true);
  const reference = pieces[0]!.token.references[0]!;
  assert.equal(reference.kind, 'quran');
  if (reference.kind === 'quran') {
    assert.equal(reference.surah, 2);
    assert.equal(reference.startAyah, 2);
    assert.equal(reference.endAyah, 30);
  }
});

test('Quick Lens insertion uses the same replace-line or insert-below rule as selected references', () => {
  const plan = (line: string) => {
    const token = scanSelectedReferences(line, collections)[0]!;
    const blocks = new Map(token.references.map(reference => [selectedReferenceIdentity(reference), `[${selectedReferenceIdentity(reference)}]`]));
    return planSelectionInsertion([{ lineIndex: 0, fullLine: line, selectedText: line, selectionStartCh: 0 }], [[token]], blocks);
  };
  assert.deepEqual(plan('[1:1] '), [{ lineIndex: 0, action: 'replace', markdown: '[quran:1:1-1]' }]);
  assert.deepEqual(plan('Testing [1:1]'), [{ lineIndex: 0, action: 'insert-below', markdown: '[quran:1:1-1]' }]);
  assert.deepEqual(plan('hello [1:1] [2:2]'), [{ lineIndex: 0, action: 'insert-below', markdown: '[quran:1:1-1]' }]);
});


test('Quick Lens tooltip describes the reference and action', () => {
  const config = getDefaultReferenceMatcherConfig();
  assert.equal(
    quickLensTooltip([{ kind: 'quran', surah: 2, startAyah: 255, endAyah: 255 }], 'insert', config, collections),
    'Click to insert Surah Al-Baqarah, 2:255',
  );
  assert.equal(
    quickLensTooltip([{ kind: 'hadith', collectionId: 'bukhari', hadithNumber: 1 }], 'preview', config, collections),
    'Click to preview Sahih Al-Bukhari:1',
  );
  assert.equal(
    quickLensReferenceLabel({ kind: 'quran', surah: 2, startAyah: 2, endAyah: 4 }, config, collections),
    'Surah Al-Baqarah, 2:2-4',
  );
});

test('Quick Lens style settings default to underline and background only and validate colors', () => {
  assert.equal(DEFAULT_QUICK_LENS_STYLE.recognizedTextColor, '');
  assert.equal(DEFAULT_QUICK_LENS_STYLE.underlineEnabled, true);
  assert.equal(DEFAULT_QUICK_LENS_STYLE.backgroundEnabled, true);
  assert.equal(DEFAULT_QUICK_LENS_STYLE.bold, false);
  assert.equal(DEFAULT_QUICK_LENS_STYLE.backgroundColor, '');
  const migrated = migrateSettings({ quickLensStyle: { bold: true, backgroundColor: '#112233', textColorEnabled: true, textColor: '#abcdef', underlineEnabled: false, backgroundEnabled: false } });
  assert.equal(migrated.quickLensStyle.recognizedTextColor, '#abcdef');
  assert.equal(migrated.quickLensStyle.bold, true);
  assert.equal(migrated.quickLensStyle.backgroundColor, '#112233');
  assert.equal(migrated.quickLensStyle.underlineEnabled, false);
  const disabledLegacy = migrateSettings({ quickLensStyle: { textColor: '#abcdef', textColorEnabled: false } });
  assert.equal(disabledLegacy.quickLensStyle.recognizedTextColor, '');
  const appearance = quickLensHighlightAppearance(migrated.quickLensStyle, 'Click to preview Sahih Al-Bukhari:1');
  assert.match(appearance.className, /qhf-ql-no-underline/);
  assert.match(appearance.className, /qhf-ql-bold/);
  assert.match(appearance.className, /qhf-ql-color-on/);
  assert.match(appearance.className, /qhf-ql-bg-off/);
  assert.equal(appearance.attributes.title, 'Click to preview Sahih Al-Bukhari:1');
  assert.match(appearance.attributes.style ?? '', /--qhf-ql-bg-color:#112233/);
  const unset = quickLensHighlightAppearance(DEFAULT_QUICK_LENS_STYLE, 'Test tooltip');
  assert.equal(unset.className, 'qhf-quick-lens-highlight');
  assert.equal(unset.attributes.style, undefined);
});
