import { Directive, HostBinding, Input, booleanAttribute } from '@angular/core';

export type UiStatus = 'basic' | 'primary' | 'success' | 'info' | 'warning' | 'danger' | string;
export type UiSize = 'tiny' | 'small' | 'medium' | 'large' | 'giant' | string;

/**
 * <button uiButton status="primary" size="small" outline|ghost fullWidth shape="round">: the buttons of the GUI
 * (filled by default). The disabled state is the native one ([disabled] on the button).
 */
@Directive({ selector: '[uiButton]' })
export class UiButtonDirective {
  @Input() size: UiSize = 'medium';
  @Input() status: UiStatus = 'basic';
  @Input() shape = 'rectangle';
  @Input() appearance: 'filled' | 'outline' | 'ghost' | string = 'filled';
  @Input({ transform: booleanAttribute }) fullWidth = false;

  @Input({ transform: booleanAttribute }) set filled(value: boolean) {
    if (value) this.appearance = 'filled';
  }
  @Input({ transform: booleanAttribute }) set outline(value: boolean) {
    if (value) this.appearance = 'outline';
  }
  @Input({ transform: booleanAttribute }) set ghost(value: boolean) {
    if (value) this.appearance = 'ghost';
  }
  /** The pulsing "hero" buttons of Nebular: filled ones here. */
  @Input({ transform: booleanAttribute }) set hero(value: boolean) {
    if (value) this.appearance = 'filled';
  }

  @HostBinding('class') get classes(): string {
    return `appearance-${this.appearance} size-${this.size} shape-${this.shape} status-${this.status}${this.fullWidth ? ' full-width' : ''} ui-transition`;
  }
}
