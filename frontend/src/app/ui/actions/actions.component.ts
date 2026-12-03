import { ChangeDetectionStrategy, Component, HostBinding, Input, ViewEncapsulation, booleanAttribute } from '@angular/core';

/** <ui-actions size="small"> with <ui-action>s: a row of items separated by a line (the header user menu). */
@Component({
  selector: 'ui-actions',
  template: '<ng-content select="ui-action"></ng-content>',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UiActionsComponent {
  @Input() size = 'small';
  @Input({ transform: booleanAttribute }) fullWidth = false;

  @HostBinding('class') get classes(): string {
    return `size-${this.size}${this.fullWidth ? ' full-width' : ''}`;
  }
}

@Component({
  selector: 'ui-action',
  template: '<ng-content></ng-content>',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UiActionComponent {
  @Input({ transform: booleanAttribute }) @HostBinding('class.disabled') disabled = false;
}
