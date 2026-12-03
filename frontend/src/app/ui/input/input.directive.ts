import { Directive, HostBinding, Input, booleanAttribute } from '@angular/core';

/** <input uiInput fieldSize="small" status="danger" fullWidth> (and textarea): the text fields of the GUI. */
@Directive({ selector: 'input[uiInput], textarea[uiInput]' })
export class UiInputDirective {
  @Input() fieldSize = 'medium';
  @Input() status = 'basic';
  @Input() shape = 'rectangle';
  @Input({ transform: booleanAttribute }) fullWidth = false;

  @HostBinding('class') get classes(): string {
    return `${this.fullWidth ? 'input-full-width ' : ''}size-${this.fieldSize} status-${this.status} shape-${this.shape} ui-transition`;
  }
}
