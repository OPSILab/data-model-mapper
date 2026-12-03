import { Directive, ElementRef, HostListener, Inject, Input, OnDestroy, Renderer2 } from '@angular/core';
import { DOCUMENT } from '@angular/common';

const OFFSET = 8;

/** uiTooltip="text" uiTooltipPlacement="top|bottom|left|right" uiTooltipStatus: a tooltip on hover/focus. */
@Directive({ selector: '[uiTooltip]' })
export class UiTooltipDirective implements OnDestroy {
  @Input() uiTooltip = '';
  @Input() uiTooltipPlacement: 'top' | 'bottom' | 'left' | 'right' | string = 'top';
  @Input() uiTooltipStatus = 'basic';

  private tooltip?: HTMLElement;

  constructor(private host: ElementRef<HTMLElement>, private renderer: Renderer2, @Inject(DOCUMENT) private document: Document) {}

  @HostListener('mouseenter')
  @HostListener('focusin')
  show(): void {
    if (this.tooltip || !this.uiTooltip) return;
    const tooltip = this.renderer.createElement('ui-tooltip') as HTMLElement;
    const placement = ['top', 'bottom', 'left', 'right'].includes(this.uiTooltipPlacement) ? this.uiTooltipPlacement : 'top';
    tooltip.className = `${placement} status-${this.uiTooltipStatus}`;
    tooltip.innerHTML = '<span class="arrow"></span><div class="content"><span></span></div>';
    (tooltip.querySelector('.content span') as HTMLElement).textContent = this.uiTooltip;
    tooltip.style.position = 'fixed';
    tooltip.style.visibility = 'hidden';
    this.document.body.appendChild(tooltip);
    const rect = this.host.nativeElement.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = tooltip;
    const position = {
      top: { left: rect.left + rect.width / 2 - width / 2, top: rect.top - height - OFFSET },
      bottom: { left: rect.left + rect.width / 2 - width / 2, top: rect.bottom + OFFSET },
      left: { left: rect.left - width - OFFSET, top: rect.top + rect.height / 2 - height / 2 },
      right: { left: rect.right + OFFSET, top: rect.top + rect.height / 2 - height / 2 },
    }[placement];
    tooltip.style.left = `${Math.max(0, position.left)}px`;
    tooltip.style.top = `${Math.max(0, position.top)}px`;
    tooltip.style.visibility = '';
    this.tooltip = tooltip;
  }

  @HostListener('mouseleave')
  @HostListener('focusout')
  @HostListener('click')
  hide(): void {
    this.tooltip?.remove();
    this.tooltip = undefined;
  }

  ngOnDestroy(): void {
    this.hide();
  }
}
