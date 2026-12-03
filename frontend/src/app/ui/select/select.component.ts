import {
  AfterContentInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, ContentChild, ContentChildren, ElementRef,
  EventEmitter, HostBinding, HostListener, Inject, Input, NgZone, OnDestroy, Output, QueryList, ViewChild,
  ViewEncapsulation, booleanAttribute, forwardRef, inject,
} from '@angular/core';
import { DOCUMENT, NgIf } from '@angular/common';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { UiIconComponent } from '../icon/icon.component';

/** The gap between the select button and its list (as the Nebular select). */
const LIST_OFFSET = 8;

/** <ui-select-label>: a fixed text shown in the button instead of the selected option. */
@Component({ selector: 'ui-select-label', template: '<ng-content></ng-content>', encapsulation: ViewEncapsulation.None, changeDetection: ChangeDetectionStrategy.OnPush })
export class UiSelectLabelComponent {}

/** The list of the options (shown under or above the select button while open). */
@Component({ selector: 'ui-option-list', template: '<ng-content></ng-content>', encapsulation: ViewEncapsulation.None, changeDetection: ChangeDetectionStrategy.OnPush })
export class UiOptionListComponent {}

/**
 * <ui-select [(ngModel)] | [(selected)] placeholder size status fullWidth> with <ui-option [value]>: a select with
 * the look of the GUI. The list opens over the page (fixed, in <body>), without touching the scroll of the page:
 * it follows the button when the page scrolls and closes on a click outside, Esc, Tab or a resize.
 */
@Component({
  selector: 'ui-select',
  template: `
    <button #button type="button" class="select-button"
      [disabled]="disabled"
      [class.placeholder]="!hasValue"
      [class.empty]="!hasValue && !placeholder"
      [class.bottom]="open && position === 'bottom'"
      [class.top]="open && position === 'top'"
      (click)="toggle()"
      (blur)="onTouched()"
      (keydown)="onKeydown($event)">
      <span>
        <ng-container *ngIf="hasValue; else placeholderTemplate">
          <ng-container *ngIf="customLabel; else selectionTemplate"><ng-content select="ui-select-label"></ng-content></ng-container>
          <ng-template #selectionTemplate>{{ selectionView }}</ng-template>
        </ng-container>
        <ng-template #placeholderTemplate>{{ placeholder }}</ng-template>
      </span>
      <ui-icon icon="chevron-down-outline" aria-hidden="true"></ui-icon>
    </button>
    <ui-option-list #list [class]="'size-' + size + ' position-' + position" [style.display]="open ? 'block' : 'none'">
      <ul class="option-list" role="listbox"><ng-content></ng-content></ul>
    </ui-option-list>
  `,
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [NgIf, UiIconComponent, UiOptionListComponent],
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => UiSelectComponent), multi: true }],
})
export class UiSelectComponent implements ControlValueAccessor, AfterContentInit, OnDestroy {
  @Input() placeholder = '';
  @Input() size = 'medium';
  @Input() status = 'basic';
  @Input() shape = 'rectangle';
  @Input() appearance = 'outline';
  @Input({ transform: booleanAttribute }) fullWidth = false;
  @Input({ transform: booleanAttribute }) disabled = false;

  /** The selected value, for [(selected)] (without forms). */
  @Input() set selected(value: unknown) {
    this.value = value;
  }
  get selected(): unknown {
    return this.value;
  }
  @Output() selectedChange = new EventEmitter<any>();

  @ContentChildren(forwardRef(() => UiOptionComponent), { descendants: true }) options: QueryList<UiOptionComponent>;
  @ContentChild(UiSelectLabelComponent) label: UiSelectLabelComponent;
  @ViewChild('button', { static: true }) button: ElementRef<HTMLButtonElement>;
  @ViewChild('list', { static: true, read: ElementRef }) list: ElementRef<HTMLElement>;

  value: unknown = undefined;
  open = false;
  position: 'bottom' | 'top' = 'bottom';
  activeIndex = -1;

  private onChange: (value: unknown) => void = () => {};
  onTouched: () => void = () => {};
  private removeListeners: Array<() => void> = [];

  constructor(
    private host: ElementRef<HTMLElement>,
    private cdr: ChangeDetectorRef,
    private zone: NgZone,
    @Inject(DOCUMENT) private document: Document,
  ) {}

  @HostBinding('class') get classes(): string {
    return `appearance-${this.appearance} size-${this.size} status-${this.status} shape-${this.shape}${this.fullWidth ? ' full-width' : ''}${this.open ? ' open' : ''} ui-transition`;
  }

  get customLabel(): boolean {
    return !!this.label;
  }

  get selectedOption(): UiOptionComponent | undefined {
    return this.options?.find((option) => option.value === this.value);
  }

  get hasValue(): boolean {
    return !!this.selectedOption;
  }

  /** The text of the selected option, as shown in the button. */
  get selectionView(): string {
    return this.selectedOption?.content ?? '';
  }

  ngAfterContentInit(): void {
    // a value written before the options were there, or options coming later (*ngFor on loaded data)
    this.options.changes.subscribe(() => this.cdr.markForCheck());
  }

  ngOnDestroy(): void {
    this.hide();
  }

  // ---- ControlValueAccessor ----
  writeValue(value: unknown): void {
    this.value = value;
    this.cdr.markForCheck();
  }
  registerOnChange(fn: (value: unknown) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(disabled: boolean): void {
    this.disabled = disabled;
    if (disabled) this.hide();
    this.cdr.markForCheck();
  }

  // ---- selection ----
  isSelected(option: UiOptionComponent): boolean {
    return option.value === this.value;
  }

  select(option: UiOptionComponent): void {
    if (option.disabled) return;
    this.value = option.value;
    this.onChange(option.value);
    this.selectedChange.emit(option.value);
    this.hide();
    this.button.nativeElement.focus();
    this.cdr.markForCheck();
  }

  // ---- list ----
  toggle(): void {
    if (this.open) this.hide();
    else this.show();
  }

  show(): void {
    if (this.open || this.disabled) return;
    const list = this.list.nativeElement;
    // in <body>: above everything (dialogs too), never cut by a parent
    this.document.body.appendChild(list);
    this.open = true;
    const options = this.options.toArray();
    // the selected option active, else the first one (Enter selects it)
    this.activeIndex = Math.max(0, options.findIndex((option) => this.isSelected(option)));
    this.place();
    this.zone.runOutsideAngular(() => {
      const onPointer = (event: Event) => {
        const target = event.target as Node;
        if (!this.host.nativeElement.contains(target) && !list.contains(target)) this.zone.run(() => this.hide());
      };
      const onScroll = (event: Event) => {
        if (!list.contains(event.target as Node)) this.place();
      };
      const onResize = () => this.zone.run(() => this.hide());
      this.document.addEventListener('mousedown', onPointer, true);
      this.document.addEventListener('touchstart', onPointer, true);
      this.document.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', onResize);
      this.removeListeners = [
        () => this.document.removeEventListener('mousedown', onPointer, true),
        () => this.document.removeEventListener('touchstart', onPointer, true),
        () => this.document.removeEventListener('scroll', onScroll, true),
        () => window.removeEventListener('resize', onResize),
      ];
    });
    setTimeout(() => this.scrollToActive());
    this.cdr.markForCheck();
  }

  hide(): void {
    this.removeListeners.forEach((remove) => remove());
    this.removeListeners = [];
    const list = this.list?.nativeElement;
    // back inside the select (removed with it)
    if (list && list.parentNode !== this.host.nativeElement) this.host.nativeElement.appendChild(list);
    if (this.open) {
      this.open = false;
      this.onTouched();
      this.cdr.markForCheck();
    }
  }

  /** The list under the button, or above it when there is no room under it. */
  private place(): void {
    const list = this.list.nativeElement;
    const rect = this.button.nativeElement.getBoundingClientRect();
    list.style.position = 'fixed';
    list.style.zIndex = '1060';
    list.style.left = `${rect.left}px`;
    list.style.width = `${rect.width}px`;
    list.style.top = '';
    list.style.bottom = '';
    const height = list.offsetHeight;
    const below = window.innerHeight - rect.bottom - LIST_OFFSET;
    const above = rect.top - LIST_OFFSET;
    const position = height > below && above > below ? 'top' : 'bottom';
    if (position === 'bottom') list.style.top = `${rect.bottom + LIST_OFFSET}px`;
    else list.style.bottom = `${window.innerHeight - rect.top + LIST_OFFSET}px`;
    if (position !== this.position) {
      this.position = position;
      this.zone.run(() => this.cdr.markForCheck());
    }
  }

  private scrollToActive(): void {
    const option = this.options.toArray()[this.activeIndex];
    option?.element.nativeElement.scrollIntoView({ block: 'nearest' });
  }

  onKeydown(event: KeyboardEvent): void {
    const options = this.options.toArray().filter((option) => !option.disabled);
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        if (!this.open) {
          this.show();
          return;
        }
        const current = options.findIndex((option) => option === this.options.toArray()[this.activeIndex]);
        const next = event.key === 'ArrowDown' ? Math.min(current + 1, options.length - 1) : Math.max(current - 1, 0);
        this.activeIndex = this.options.toArray().indexOf(options[next]);
        this.scrollToActive();
        break;
      }
      case 'Enter':
      case ' ':
        if (this.open && this.activeIndex > -1) {
          event.preventDefault();
          this.select(this.options.toArray()[this.activeIndex]);
        }
        break;
      case 'Escape':
      case 'Tab':
        this.hide();
        break;
    }
  }
}

/** <ui-option [value]>: an option of <ui-select>; its text is what the button shows once selected. */
@Component({
  selector: 'ui-option',
  template: '<ng-content></ng-content>',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.Eager,
  host: { role: 'option', tabindex: '-1' },
})
export class UiOptionComponent {
  @Input() value: any;
  @Input({ transform: booleanAttribute }) disabled = false;

  @HostBinding('attr.disabled') get disabledAttribute(): string | null {
    return this.disabled ? '' : null;
  }

  private parent = inject(UiSelectComponent, { optional: true });
  readonly element = inject<ElementRef<HTMLElement>>(ElementRef);

  get content(): string {
    return (this.element.nativeElement.textContent || '').trim();
  }

  @HostBinding('class') get classes(): string {
    if (!this.parent) return 'ui-transition';
    const options = this.parent.options?.toArray() ?? [];
    return `${this.parent.isSelected(this) ? 'selected ' : ''}${options[this.parent.activeIndex] === this ? 'active ' : ''}ui-transition`;
  }

  @HostListener('click')
  onClick(): void {
    this.parent?.select(this);
  }
}
