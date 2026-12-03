import { Directive, ElementRef, HostBinding, Input, OnDestroy, Renderer2 } from '@angular/core';

/**
 * [uiSpinner]="loading" uiSpinnerStatus="basic" uiSpinnerSize="medium" uiSpinnerMessage="...": covers the element
 * with a spinner while the value is true.
 */
@Directive({ selector: '[uiSpinner]' })
export class UiSpinnerDirective implements OnDestroy {
  @Input() uiSpinnerStatus = 'basic';
  @Input() uiSpinnerSize = 'medium';
  @Input() uiSpinnerMessage = '';

  @HostBinding('class.ui-spinner-container') shown = false;

  private spinner?: HTMLElement;

  constructor(private host: ElementRef<HTMLElement>, private renderer: Renderer2) {}

  @Input() set uiSpinner(value: unknown) {
    // as written in the templates: [uiSpinner]="x", also [uiSpinner]="[x]" or "(x)"
    const on = Array.isArray(value) ? !!value[0] : !!value;
    if (on) this.show();
    else this.hide();
  }

  ngOnDestroy(): void {
    this.hide();
  }

  private show(): void {
    if (this.spinner) return;
    const spinner = this.renderer.createElement('ui-spinner') as HTMLElement;
    spinner.className = `size-${this.uiSpinnerSize} status-${this.uiSpinnerStatus}`;
    const circle = this.renderer.createElement('span');
    circle.className = 'spin-circle';
    spinner.appendChild(circle);
    if (this.uiSpinnerMessage) {
      const message = this.renderer.createElement('span');
      message.className = 'message';
      message.textContent = this.uiSpinnerMessage;
      spinner.appendChild(message);
    }
    this.renderer.appendChild(this.host.nativeElement, spinner);
    this.spinner = spinner;
    this.shown = true;
  }

  private hide(): void {
    if (!this.spinner) return;
    this.renderer.removeChild(this.host.nativeElement, this.spinner);
    this.spinner = undefined;
    this.shown = false;
  }
}
