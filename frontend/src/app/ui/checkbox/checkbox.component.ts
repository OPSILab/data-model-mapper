import { ChangeDetectionStrategy, ChangeDetectorRef, Component, EventEmitter, Input, Output, ViewEncapsulation, booleanAttribute, forwardRef } from '@angular/core';
import { NgIf } from '@angular/common';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { UiIconComponent } from '../icon/icon.component';

/** <ui-checkbox [(ngModel)] | [(checked)] status>text</ui-checkbox> */
@Component({
  selector: 'ui-checkbox',
  template: `
    <label class="label">
      <input type="checkbox" class="native-input visually-hidden"
        [disabled]="disabled"
        [checked]="checked"
        [indeterminate]="indeterminate"
        (change)="toggle($event)"
        (blur)="onTouched()"
        (click)="$event.stopPropagation()">
      <span class="custom-checkbox" [class.checked]="checked" [class.indeterminate]="indeterminate">
        <ui-icon *ngIf="indeterminate" icon="minus-bold-outline" class="custom-checkbox-icon"></ui-icon>
        <ui-icon *ngIf="checked && !indeterminate" icon="checkmark-bold-outline" class="custom-checkbox-icon"></ui-icon>
      </span>
      <span class="text"><ng-content></ng-content></span>
    </label>
  `,
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [NgIf, UiIconComponent],
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => UiCheckboxComponent), multi: true }],
  host: { '[class]': "'status-' + status + ' ui-transition'" },
})
export class UiCheckboxComponent implements ControlValueAccessor {
  @Input({ transform: booleanAttribute }) checked = false;
  @Input({ transform: booleanAttribute }) disabled = false;
  @Input({ transform: booleanAttribute }) indeterminate = false;
  @Input() status = 'basic';
  @Output() checkedChange = new EventEmitter<boolean>();

  private onChange: (value: boolean) => void = () => {};
  onTouched: () => void = () => {};

  constructor(private cdr: ChangeDetectorRef) {}

  toggle(event: Event): void {
    this.checked = (event.target as HTMLInputElement).checked;
    this.indeterminate = false;
    this.onChange(this.checked);
    this.checkedChange.emit(this.checked);
  }

  writeValue(value: unknown): void {
    this.checked = !!value;
    this.cdr.markForCheck();
  }
  registerOnChange(fn: (value: boolean) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(disabled: boolean): void {
    this.disabled = disabled;
    this.cdr.markForCheck();
  }
}
