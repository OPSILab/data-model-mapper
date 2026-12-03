import { ChangeDetectionStrategy, Component, HostBinding, Input, ViewEncapsulation } from '@angular/core';
import { NgIf } from '@angular/common';
import { UiIconComponent } from '../icon/icon.component';

/** <ui-card [status] [accent] [size]> with <ui-card-header>, <ui-card-body>, <ui-card-footer>. */
@Component({
  selector: 'ui-card',
  template: `<ng-content select="ui-card-header"></ng-content><ng-content select="ui-card-body"></ng-content><ng-content></ng-content><ng-content select="ui-card-footer"></ng-content>`,
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UiCardComponent {
  @Input() status = '';
  @Input() accent = '';
  @Input() size = '';

  @HostBinding('class') get classes(): string {
    return [
      this.size ? `size-${this.size}` : '',
      this.status ? `status-${this.status}` : '',
      this.accent ? `accent accent-${this.accent}` : '',
    ].filter(Boolean).join(' ');
  }
}

@Component({ selector: 'ui-card-header', template: '<ng-content></ng-content>', encapsulation: ViewEncapsulation.None, changeDetection: ChangeDetectionStrategy.OnPush })
export class UiCardHeaderComponent {}

@Component({ selector: 'ui-card-body', template: '<ng-content></ng-content>', encapsulation: ViewEncapsulation.None, changeDetection: ChangeDetectionStrategy.OnPush })
export class UiCardBodyComponent {}

@Component({ selector: 'ui-card-footer', template: '<ng-content></ng-content>', encapsulation: ViewEncapsulation.None, changeDetection: ChangeDetectionStrategy.OnPush })
export class UiCardFooterComponent {}

@Component({ selector: 'ui-card-front', template: '<ng-content></ng-content>', encapsulation: ViewEncapsulation.None, changeDetection: ChangeDetectionStrategy.OnPush })
export class UiCardFrontComponent {}

@Component({ selector: 'ui-card-back', template: '<ng-content></ng-content>', encapsulation: ViewEncapsulation.None, changeDetection: ChangeDetectionStrategy.OnPush })
export class UiCardBackComponent {}

/** A card with a second card (back) that slides over it with the arrow in the corner. */
@Component({
  selector: 'ui-reveal-card',
  template: `
    <ng-content select="ui-card-front"></ng-content>
    <div class="second-card-container"><ng-content select="ui-card-back"></ng-content></div>
    <a *ngIf="showToggleButton" class="reveal-button" (click)="toggle()"><ui-icon icon="chevron-down-outline" aria-hidden="true"></ui-icon></a>
  `,
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIf, UiIconComponent],
})
export class UiRevealCardComponent {
  @Input() @HostBinding('class.revealed') revealed = false;
  @Input() showToggleButton = true;

  toggle(): void {
    this.revealed = !this.revealed;
  }
}
