import { Inject, Injectable, NgZone } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { ICONS } from '../icon/icons';

export interface UiToastConfig {
  status: string;
  duration: number;
  destroyByClick: boolean;
  hasIcon: boolean;
  preventDuplicates: boolean;
  /** Where the toasts appear: top-right, top-left, bottom-right (default), bottom-left. */
  position: string;
}

const ICON_OF_STATUS: Record<string, string> = {
  danger: 'flash-outline',
  success: 'checkmark-outline',
  info: 'question-mark-outline',
  warning: 'alert-triangle-outline',
  primary: 'email-outline',
  basic: 'email-outline',
};

/** Short messages in a corner of the window (bottom right by default), closed after a while or with a click. */
@Injectable({ providedIn: 'root' })
export class UiToastService {
  private last?: { key: string; element: HTMLElement };

  constructor(@Inject(DOCUMENT) private document: Document, private zone: NgZone) {}

  show(message: string, title = '', userConfig: Partial<UiToastConfig> = {}): void {
    const config: UiToastConfig = {
      status: 'basic',
      duration: 3000,
      destroyByClick: true,
      hasIcon: true,
      preventDuplicates: false,
      position: 'bottom-right',
      ...userConfig,
    };
    const key = `${config.status}|${title}|${message}`;
    if (config.preventDuplicates && this.last?.key === key && this.last.element.isConnected) return;

    const toast = this.document.createElement('ui-toast');
    const icon = config.hasIcon ? ICON_OF_STATUS[config.status] : undefined;
    toast.className = `status-${config.status}${config.destroyByClick ? ' destroy-by-click' : ''}${icon ? ' has-icon' : ' default'}`;
    if (icon) {
      const container = this.document.createElement('div');
      container.className = 'icon-container';
      const element = this.document.createElement('ui-icon');
      element.innerHTML = ICONS[icon]; // our own markup
      container.appendChild(element);
      toast.appendChild(container);
    }
    const content = this.document.createElement('div');
    content.className = 'content-container';
    const titleElement = this.document.createElement('span');
    titleElement.className = 'title subtitle';
    titleElement.textContent = title ?? '';
    const messageElement = this.document.createElement('div');
    messageElement.className = 'message';
    messageElement.textContent = message ?? '';
    content.append(titleElement, messageElement);
    toast.appendChild(content);

    const remove = () => toast.remove();
    if (config.destroyByClick) toast.addEventListener('click', remove);
    const container = this.container(config.position);
    if (config.position.startsWith('top')) container.prepend(toast);
    else container.appendChild(toast);
    if (config.duration > 0) this.zone.runOutsideAngular(() => setTimeout(remove, config.duration));
    this.last = { key, element: toast };
  }

  success(message: string, title = '', config: Partial<UiToastConfig> = {}): void {
    this.show(message, title, { ...config, status: 'success' });
  }
  info(message: string, title = '', config: Partial<UiToastConfig> = {}): void {
    this.show(message, title, { ...config, status: 'info' });
  }
  warning(message: string, title = '', config: Partial<UiToastConfig> = {}): void {
    this.show(message, title, { ...config, status: 'warning' });
  }
  danger(message: string, title = '', config: Partial<UiToastConfig> = {}): void {
    this.show(message, title, { ...config, status: 'danger' });
  }
  primary(message: string, title = '', config: Partial<UiToastConfig> = {}): void {
    this.show(message, title, { ...config, status: 'primary' });
  }

  private container(position: string): HTMLElement {
    let container = this.document.querySelector<HTMLElement>(`body > ui-toastr-container.${position}`);
    if (!container) {
      container = this.document.createElement('ui-toastr-container');
      container.className = position;
      this.document.body.appendChild(container);
    }
    return container;
  }
}
