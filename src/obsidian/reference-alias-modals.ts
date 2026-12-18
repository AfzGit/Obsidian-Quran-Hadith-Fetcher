import { App, Notice, setIcon } from 'obsidian';
import type { ReferenceAliasEntryRef, ReferenceMatcherConfig } from '../core/reference-matcher';
import { hadithCollectionOrder } from '../core/catalog';
import {
  aliasConflictLabels,
  aliasMatchesTestWord,
  buildReferenceAliasIndex,
  formatAliasList,
  resetReferenceMatcherKind,
  parseAliasesInput,
  referenceMatcherEntries,
  regexConflictLabels,
  regexPatternError,
  withReferenceEntryAliases,
} from '../core/reference-matcher';
import { PluginModal, createButton } from './ui';

export interface ReferenceAliasModalHost {
  getConfig(): ReferenceMatcherConfig;
  saveConfig(config: ReferenceMatcherConfig): Promise<void>;
}

function conflictTitle(conflicts: readonly string[]): string {
  return `Conflicts with: ${conflicts.join('; ')}`;
}

/** Alias rows follow Surah number or Hadith index so Bukhari, Muslim, ... come first. */
function sortedAliasEntries(config: ReferenceMatcherConfig, kind: 'surah' | 'hadith'): ReferenceAliasEntryRef[] {
  const entries = referenceMatcherEntries(config).filter(entry => entry.kind === kind);
  if (kind === 'hadith') {
    entries.sort((a, b) => hadithCollectionOrder(String(a.id)) - hadithCollectionOrder(String(b.id)) || a.entry.name.localeCompare(b.entry.name));
  } else {
    entries.sort((a, b) => Number(a.id) - Number(b.id));
  }
  return entries;
}

/** Table of Surah and Hadith entries with editable aliases and JSON import/export. */
export class ReferenceAliasesModal extends PluginModal {
  private tableWrap!: HTMLElement;
  constructor(app: App, private readonly host: ReferenceAliasModalHost, private readonly kind: 'surah' | 'hadith') { super(app); }

  override onOpen(): void {
    this.prepare(this.kind === 'surah' ? 'Surah Aliases' : 'Hadith Book Aliases');
    this.modalEl.addClass('qhf-alias-modal');
    this.addHeaderResetButton();
    this.tableWrap = this.contentEl.createDiv({ cls: 'qhf-alias-table-wrap' });
    this.renderTable();
  }

  private addHeaderResetButton(): void {
    const header = this.titleEl.parentElement ?? this.modalEl;
    header.querySelector('.qhf-alias-header-reset')?.remove();
    const label = this.kind === 'surah' ? 'Surah' : 'Hadith';
    const reset = createButton(header, 'Reset', 'rotate-ccw', () => { void this.resetAliases(); }, {
      cls: 'qhf-alias-header-reset',
      title: `Reset ${label} aliases to default`,
      ariaLabel: `Reset ${label} aliases to default`,
    });
    const closeButton = header.querySelector('.modal-close-button');
    if (closeButton?.parentElement === header) header.insertBefore(reset, closeButton);
    else header.appendChild(reset);
  }

  private async resetAliases(): Promise<void> {
    const resetConfig = resetReferenceMatcherKind(this.host.getConfig(), this.kind);
    await this.host.saveConfig(resetConfig);
    this.renderTable();
    new Notice(`${this.kind === 'surah' ? 'Surah' : 'Hadith'} aliases reset to default.`);
  }

  private renderTable(): void {
    this.tableWrap.empty();
    const config = this.host.getConfig();
    const entries = sortedAliasEntries(config, this.kind);
    const owners = buildReferenceAliasIndex(config);
    const table = this.tableWrap.createEl('table', { cls: 'qhf-alias-table' });
    const thead = table.createEl('thead');
    const headRow = thead.createEl('tr');
    headRow.createEl('th', { text: 'Surah and Hadith Names' });
    headRow.createEl('th', { text: 'Aliases assigned' });
    headRow.createEl('th', { text: '' });
    const tbody = table.createEl('tbody');
    entries.forEach((entry, index) => {
      const row = tbody.createEl('tr', { cls: `qhf-alias-row qhf-alias-row-${entry.kind}` });
      row.createEl('td', { text: entry.label, cls: 'qhf-alias-name' });
      const aliasesCell = row.createEl('td', { cls: 'qhf-alias-assigned' });
      const tokens = [
        ...parseAliasesInput(entry.entry.aliases).map(value => ({ value, regex: false })),
        ...(entry.entry.regexAliases ?? []).map(value => ({ value, regex: true })),
      ];
      if (!tokens.length) aliasesCell.createSpan({ text: '—', cls: 'qhf-alias-empty' });
      tokens.forEach((token, aliasIndex) => {
        if (aliasIndex > 0) aliasesCell.append(', ');
        const span = aliasesCell.createSpan({ text: token.regex ? `/${token.value}/` : token.value, cls: 'qhf-alias-token' });
        if (token.regex) span.addClass('qhf-alias-regex-token');
        const error = token.regex ? regexPatternError(token.value) : null;
        const conflicts = token.regex
          ? (error ? [] : regexConflictLabels(owners, entry.kind, entry.id, token.value))
          : aliasConflictLabels(owners, entry.kind, entry.id, token.value);
        if (error || conflicts.length) {
          span.addClass('qhf-alias-conflict');
          const title = error ? `Invalid regular expression: ${error}` : conflictTitle(conflicts);
          span.setAttr('title', title);
          span.setAttr('aria-label', `${token.value}. ${title}`);
        }
      });
      const actionsCell = row.createEl('td', { cls: 'qhf-alias-row-actions' });
      const edit = createButton(actionsCell, 'Edit', 'pencil', () => {
        new AliasEditModal(this.app, this.host, this.kind, index, () => this.renderTable()).open();
      });
      edit.addClass('qhf-alias-edit-button');
    });
  }
}

/** Edit one entry's alias list with continuous add inputs and Prev/Next navigation. */
export class AliasEditModal extends PluginModal {
  private entries: ReferenceAliasEntryRef[] = [];
  private currentIndex: number;
  private draftAliases: Array<{ value: string; regex: boolean; test: string }> = [];
  private listEl!: HTMLElement;
  private pendingFocus: number | null = null;
  private saving: Promise<void> = Promise.resolve();
  private closing = false;

  constructor(
    app: App,
    private readonly host: ReferenceAliasModalHost,
    private readonly kind: 'surah' | 'hadith',
    startIndex: number,
    private readonly onChanged: () => void,
  ) {
    super(app);
    this.currentIndex = startIndex;
  }

  override onOpen(): void {
    this.prepare('Edit Aliases');
    this.modalEl.addClass('qhf-alias-edit-modal');
    this.entries = sortedAliasEntries(this.host.getConfig(), this.kind);
    this.currentIndex = Math.max(0, Math.min(this.currentIndex, this.entries.length - 1));
    this.loadEntry();
    this.renderAll();
  }

  override onClose(): void {
    if (!this.closing) {
      this.closing = true;
      void this.persistDraft().then(() => this.onChanged());
    }
    super.onClose();
  }

  private loadEntry(): void {
    const entry = this.entries[this.currentIndex];
    this.draftAliases = entry ? [
      ...parseAliasesInput(entry.entry.aliases).map(value => ({ value, regex: false, test: '' })),
      ...(entry.entry.regexAliases ?? []).map(value => ({ value, regex: true, test: '' })),
    ] : [];
  }

  private renderAll(): void {
    this.contentEl.empty();
    const entry = this.entries[this.currentIndex];
    if (!entry) return;
    const header = this.contentEl.createDiv({ cls: 'qhf-alias-edit-header' });
    const heading = header.createDiv({ cls: 'qhf-alias-edit-heading' });
    heading.createDiv({ text: entry.label, cls: 'qhf-alias-edit-name' });
    heading.createDiv({ text: `${this.currentIndex + 1} of ${this.entries.length}`, cls: 'qhf-alias-edit-position' });
    const nav = header.createDiv({ cls: 'qhf-alias-edit-nav' });
    const previous = createButton(nav, 'Previous', 'chevron-left', () => void this.navigate(-1));
    previous.disabled = this.currentIndex <= 0;
    const next = createButton(nav, 'Next', 'chevron-right', () => void this.navigate(1));
    next.disabled = this.currentIndex >= this.entries.length - 1;
    this.contentEl.createEl('p', {
      text: 'Add aliases one at a time, or paste comma-separated aliases and press Enter. Tick Regex to treat an input as a regular expression. Use the right box to test comma-separated words; test words are never saved.',
      cls: 'qhf-alias-description',
    });
    this.listEl = this.contentEl.createDiv({ cls: 'qhf-alias-edit-list' });
    this.renderRows();
    const actions = this.contentEl.createDiv({ cls: 'qhf-alias-edit-actions' });
    createButton(actions, 'Add alias', 'plus', () => this.addAlias());
  }

  private renderRows(focusIndex = this.pendingFocus): void {
    this.pendingFocus = null;
    this.listEl.empty();
    this.draftAliases.forEach((item, index) => {
      const row = this.listEl.createDiv({ cls: 'qhf-alias-edit-row' });
      const input = row.createEl('input', {
        type: 'text',
        cls: 'qhf-alias-edit-input',
        attr: { value: item.value, placeholder: item.regex ? 'Regular expression' : 'Alias', 'aria-label': `Alias ${index + 1}` },
      });
      input.value = item.value;
      if (item.regex) row.addClass('qhf-alias-regex-row');
      const testInput = row.createEl('input', {
        type: 'text',
        cls: `qhf-alias-test-input${item.regex ? '' : ' qhf-hidden'}`,
        attr: { value: item.test, placeholder: 'Test Word(s): bukhari, bokhari, bkhr', 'aria-label': `Test alias ${index + 1}` },
      });
      testInput.value = item.test;
      if (item.regex) this.updateTestResult(testInput, item);
      testInput.addEventListener('input', () => {
        item.test = testInput.value;
        this.updateTestResult(testInput, item);
      });
      const regexLabel = row.createEl('label', { cls: 'qhf-alias-regex-label', attr: { title: 'Add this input as a regular expression' } });
      const checkbox = regexLabel.createEl('input', { type: 'checkbox', cls: 'qhf-alias-regex-check' });
      checkbox.checked = item.regex;
      regexLabel.appendText('Regex');
      this.updateConflict(input, item);
      input.addEventListener('input', () => {
        item.value = input.value;
        this.updateConflict(input, item);
        this.updateTestResult(testInput, item);
      });
      input.addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        this.commitRow(index, true);
      });
      input.addEventListener('change', () => this.formatRow(index, input));
      checkbox.addEventListener('change', () => {
        item.regex = checkbox.checked;
        input.placeholder = item.regex ? 'Regular expression' : 'Alias';
        row.toggleClass('qhf-alias-regex-row', item.regex);
        testInput.toggleClass('qhf-hidden', !item.regex);
        this.updateConflict(input, item);
        if (item.regex) this.updateTestResult(testInput, item);
        void this.persistDraft();
      });
      const remove = row.createEl('button', { cls: 'qhf-alias-remove', attr: { type: 'button', 'aria-label': `Remove alias ${index + 1}`, title: 'Remove alias' } });
      setIcon(remove, 'trash-2');
      remove.addEventListener('mousedown', event => event.preventDefault());
      remove.addEventListener('click', () => {
        this.draftAliases.splice(index, 1);
        void this.persistDraft();
        this.renderRows(Math.min(index, this.draftAliases.length - 1));
      });
      row.dataset.aliasIndex = String(index);
    });
    if (focusIndex !== null && focusIndex >= 0 && focusIndex < this.draftAliases.length) {
      const inputs = this.listEl.querySelectorAll<HTMLInputElement>('.qhf-alias-edit-input');
      const target = inputs[focusIndex];
      if (target) { target.focus(); target.scrollIntoView({ block: 'nearest' }); }
    }
  }

  private updateConflict(input: HTMLInputElement, item: { value: string; regex: boolean }): void {
    const config = this.host.getConfig();
    const entry = this.entries[this.currentIndex];
    if (!entry) return;
    const owners = buildReferenceAliasIndex(config);
    if (item.regex) {
      const pattern = item.value.trim();
      const error = pattern ? regexPatternError(pattern) : null;
      const conflicts = pattern && !error ? regexConflictLabels(owners, entry.kind, entry.id, pattern) : [];
      const invalid = Boolean(error);
      input.toggleClass('qhf-alias-conflict', invalid || conflicts.length > 0);
      if (error) input.setAttr('title', `Invalid regular expression: ${error}`);
      else if (conflicts.length) input.setAttr('title', conflictTitle(conflicts));
      else input.removeAttribute('title');
      return;
    }
    const aliases = parseAliasesInput(item.value);
    const conflicts = [...new Set(aliases.flatMap(alias => aliasConflictLabels(owners, entry.kind, entry.id, alias)))];
    input.toggleClass('qhf-alias-conflict', conflicts.length > 0);
    if (conflicts.length) input.setAttr('title', conflictTitle(conflicts));
    else input.removeAttribute('title');
  }

  private updateTestResult(input: HTMLInputElement, item: { value: string; regex: boolean; test: string }): void {
    const entry = this.entries[this.currentIndex];
    if (!entry) return;
    const words = item.test.split(',').map(word => word.trim()).filter(Boolean);
    if (!words.length) {
      input.removeClass('qhf-alias-test-match', 'qhf-alias-test-mismatch');
      input.removeAttribute('title');
      return;
    }
    const config = this.host.getConfig();
    const failed = words.filter(word => !aliasMatchesTestWord(entry.kind, item.value, item.regex, word, config));
    input.toggleClass('qhf-alias-test-match', failed.length === 0);
    input.toggleClass('qhf-alias-test-mismatch', failed.length > 0);
    input.setAttr('title', failed.length ? `No match for: ${failed.join(', ')}` : 'All test words match.');
  }

  private formatRow(index: number, input: HTMLInputElement): void {
    const item = this.draftAliases[index];
    if (!item) return;
    if (item.regex) {
      const formatted = item.value.trim();
      item.value = formatted;
      if (input.value !== formatted) input.value = formatted;
    } else {
      const parsed = parseAliasesInput(input.value);
      const formatted = formatAliasList(parsed);
      item.value = formatted;
      if (input.value !== formatted) input.value = formatted;
    }
    this.updateConflict(input, item);
    void this.persistDraft();
  }

  private commitRow(index: number, openNext: boolean): void {
    const item = this.draftAliases[index] ?? { value: '', regex: false, test: '' };
    if (item.regex) {
      const pattern = item.value.trim();
      if (pattern) this.draftAliases[index] = { value: pattern, regex: true, test: item.test };
      else this.draftAliases.splice(index, 1);
      const insertAt = pattern ? index + 1 : index;
      if (openNext) this.draftAliases.splice(insertAt, 0, { value: '', regex: false, test: '' });
      this.pendingFocus = openNext ? insertAt : Math.min(index, this.draftAliases.length - 1);
    } else {
      const parsed = parseAliasesInput(item.value);
      this.draftAliases.splice(index, 1, ...parsed.map(value => ({ value, regex: false, test: '' })));
      if (openNext) this.draftAliases.splice(index + parsed.length, 0, { value: '', regex: false, test: '' });
      this.pendingFocus = openNext ? index + parsed.length : Math.min(index, this.draftAliases.length - 1);
    }
    void this.persistDraft();
    this.renderRows();
  }

  private addAlias(): void {
    this.draftAliases.push({ value: '', regex: false, test: '' });
    this.renderRows(this.draftAliases.length - 1);
  }

  private persistDraft(): Promise<void> {
    const entry = this.entries[this.currentIndex];
    if (!entry) return this.saving;
    const aliases = parseAliasesInput(this.draftAliases.filter(item => !item.regex).map(item => item.value));
    const regexAliases = this.draftAliases.filter(item => item.regex).map(item => item.value.trim()).filter(Boolean);
    this.saving = this.saving.then(async () => {
      const current = referenceMatcherEntries(this.host.getConfig()).find(item => item.kind === entry.kind && item.id === entry.id);
      if (!current) return;
      const config = withReferenceEntryAliases(this.host.getConfig(), current.kind, current.index, aliases, regexAliases);
      await this.host.saveConfig(config);
    });
    return this.saving;
  }

  private async navigate(delta: number): Promise<void> {
    await this.persistDraft();
    this.entries = sortedAliasEntries(this.host.getConfig(), this.kind);
    const nextIndex = this.currentIndex + delta;
    if (nextIndex < 0 || nextIndex >= this.entries.length) return;
    this.currentIndex = nextIndex;
    this.loadEntry();
    this.renderAll();
  }
}
