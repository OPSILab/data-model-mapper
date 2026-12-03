import { Directive, ElementRef, HostBinding, Input, booleanAttribute } from '@angular/core';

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

  constructor(private host: ElementRef<HTMLElement>) {}

  @HostBinding('class') get classes(): string {
    return `appearance-${this.appearance} size-${this.size} shape-${this.shape} status-${this.status}${this.fullWidth ? ' full-width' : ''}${this.iconClasses} ui-transition`;
  }

  /** icon-start / icon-end: an <ui-icon> first / last in the button (both: an icon-only button, with less padding). */
  private get iconClasses(): string {
    const nodes = Array.from(this.host.nativeElement.childNodes).filter(
      (node) => node.nodeType === Node.ELEMENT_NODE || (node.nodeType === Node.TEXT_NODE && node.textContent.trim()),
    );
    const isIcon = (node: Node | undefined) => node?.nodeName === 'UI-ICON';
    return `${isIcon(nodes[0]) ? ' icon-start' : ''}${isIcon(nodes[nodes.length - 1]) ? ' icon-end' : ''}`;
  }
}
