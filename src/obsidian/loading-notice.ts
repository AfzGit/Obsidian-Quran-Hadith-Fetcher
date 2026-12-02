import { Notice } from 'obsidian';

export interface LoadingNotice {
  notice: Notice;
  titleEl: HTMLElement;
  detailEl: HTMLElement;
  progressEl: HTMLProgressElement;
  setProgress(value: number, detail: string): void;
  setIndeterminate(detail: string): void;
  hide(): void;
}

/** Indefinite notice with a progress bar and a changing step description. */
export function createLoadingNotice(title: string): LoadingNotice {
  const fragment = document.createDocumentFragment();
  const container = document.createElement('div');
  container.addClass('qhf-offline-notice');
  const titleEl = container.createDiv({ cls: 'qhf-offline-notice-title', text: title });
  const progressEl = container.createEl('progress', { cls: 'qhf-offline-notice-progress' });
  progressEl.max = 100;
  progressEl.value = 0;
  const detailEl = container.createDiv({ cls: 'qhf-offline-notice-detail', text: 'Starting…' });
  fragment.appendChild(container);
  return {
    notice: new Notice(fragment, 0),
    titleEl,
    detailEl,
    progressEl,
    setProgress(value: number, detail: string): void {
      progressEl.value = Math.max(0, Math.min(100, value));
      detailEl.setText(detail);
    },
    setIndeterminate(detail: string): void {
      progressEl.removeAttribute('value');
      detailEl.setText(detail);
    },
    hide(): void {
      this.notice.hide();
    },
  };
}
