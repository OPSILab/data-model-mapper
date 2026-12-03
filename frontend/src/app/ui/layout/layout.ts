import {
  ChangeDetectionStrategy, ChangeDetectorRef, Component, HostBinding, HostListener, Injectable, Input, OnDestroy, OnInit,
  ViewEncapsulation, booleanAttribute,
} from '@angular/core';
import { Subject, Subscription } from 'rxjs';
import { filter } from 'rxjs/operators';

/** Opens/closes the sidebars by tag (the menu button of the header). */
@Injectable({ providedIn: 'root' })
export class UiSidebarService {
  private toggle$ = new Subject<{ compact: boolean; tag?: string }>();

  toggle(compact = false, tag?: string): void {
    this.toggle$.next({ compact, tag });
  }

  onToggle() {
    return this.toggle$.asObservable();
  }
}

/**
 * The page frame: <ui-layout windowMode withScroll> with <ui-layout-header fixed>, <ui-sidebar>, <ui-layout-column>,
 * <ui-layout-footer>. The page scrolls inside it (withScroll), never the document.
 */
@Component({
  selector: 'ui-layout',
  template: `
    <div class="scrollable-container">
      <div class="layout">
        <ng-content select="ui-layout-header"></ng-content>
        <div class="layout-container">
          <ng-content select="ui-sidebar"></ng-content>
          <div class="content">
            <div class="columns"><ng-content select="ui-layout-column"></ng-content></div>
            <ng-content select="ui-layout-footer"></ng-content>
          </div>
        </div>
      </div>
    </div>
  `,
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UiLayoutComponent {
  @HostBinding('class.window-mode') windowModeValue = false;
  @Input({ transform: booleanAttribute }) @HostBinding('class.with-scroll') withScroll = false;

  /** Centered, at most 1920px wide, scrolling inside (withScroll). */
  @Input({ transform: booleanAttribute }) set windowMode(value: boolean) {
    this.windowModeValue = value;
    this.withScroll = value;
  }
}

@Component({
  selector: 'ui-layout-header',
  template: '<nav [class.fixed]="fixed"><ng-content></ng-content></nav>',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UiLayoutHeaderComponent {
  @Input({ transform: booleanAttribute }) @HostBinding('class.fixed') fixed = false;
}

@Component({
  selector: 'ui-layout-footer',
  template: '<nav [class.fixed]="fixed"><ng-content></ng-content></nav>',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UiLayoutFooterComponent {
  @Input({ transform: booleanAttribute }) @HostBinding('class.fixed') fixed = false;
}

@Component({
  selector: 'ui-layout-column',
  template: '<ng-content></ng-content>',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UiLayoutColumnComponent {}

type SidebarState = 'expanded' | 'compacted' | 'collapsed';

/**
 * <ui-sidebar tag responsive>: the side menu. Responsive: collapsed under 576px, compacted (icons only) under 992px,
 * expanded above; the header button switches it (UiSidebarService.toggle).
 */
@Component({
  selector: 'ui-sidebar',
  template: `
    <div class="main-container main-container-fixed">
      <div class="scrollable" (click)="onClick($event)"><ng-content></ng-content></div>
    </div>
  `,
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class UiSidebarComponent implements OnInit, OnDestroy {
  @Input() tag: string;
  @Input({ transform: booleanAttribute }) responsive = false;
  @Input() state: SidebarState = 'expanded';

  private subscription: Subscription;
  private mobile = false;

  constructor(private service: UiSidebarService, private cdr: ChangeDetectorRef) {}

  @HostBinding('class') get classes(): string {
    return `start ${this.state}`;
  }

  ngOnInit(): void {
    this.subscription = this.service
      .onToggle()
      .pipe(filter(({ tag }) => !tag || tag === this.tag))
      .subscribe(({ compact }) => this.toggle(compact));
    if (this.responsive) this.onResize();
  }

  ngOnDestroy(): void {
    this.subscription?.unsubscribe();
  }

  @HostListener('window:resize')
  onResize(): void {
    if (!this.responsive) return;
    const width = window.innerWidth;
    const state: SidebarState = width < 576 ? 'collapsed' : width < 992 ? 'compacted' : 'expanded';
    this.mobile = width < 768;
    if (state !== this.responsiveState) {
      this.responsiveState = state;
      this.state = state;
      this.cdr.markForCheck();
    }
  }
  private responsiveState?: SidebarState;

  toggle(compact: boolean): void {
    if (this.responsive && this.mobile) compact = false;
    const closed = this.state === 'compacted' || this.state === 'collapsed';
    this.state = closed ? 'expanded' : compact ? 'compacted' : 'collapsed';
    this.cdr.markForCheck();
  }

  /** On a phone the open menu closes once an item is chosen. */
  onClick(event: Event): void {
    if (this.responsive && this.mobile && this.state === 'expanded' && (event.target as HTMLElement).closest('a')) {
      this.state = 'collapsed';
    }
  }
}
