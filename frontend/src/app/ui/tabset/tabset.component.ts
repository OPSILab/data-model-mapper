import { AfterContentInit, ChangeDetectionStrategy, Component, ContentChildren, EventEmitter, HostBinding, Input, Output, QueryList, ViewEncapsulation, booleanAttribute } from '@angular/core';
import { NgFor } from '@angular/common';

/** <ui-tab tabTitle="..." [active]>: a tab of <ui-tabset>. */
@Component({
  selector: 'ui-tab',
  template: '<ng-content></ng-content>',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class UiTabComponent {
  @Input() tabTitle = '';
  @Input() tabId: string;
  @Input({ transform: booleanAttribute }) disabled = false;
  @Input({ transform: booleanAttribute }) @HostBinding('class.content-active') active = false;
}

/** <ui-tabset (changeTab)> with <ui-tab>s: the titles in a row, the content of the active tab under them. */
@Component({
  selector: 'ui-tabset',
  template: `
    <ul class="tabset">
      <li *ngFor="let tab of tabs" class="tab" [class.active]="tab.active" [class.disabled]="tab.disabled"
        [attr.tabindex]="tab.disabled ? -1 : 0" [attr.data-tab-id]="tab.tabId"
        (click)="selectTab(tab)" (keyup.space)="selectTab(tab)" (keyup.enter)="selectTab(tab)">
        <a href (click)="$event.preventDefault()" tabindex="-1" class="tab-link"><span class="tab-text">{{ tab.tabTitle }}</span></a>
      </li>
    </ul>
    <ng-content select="ui-tab"></ng-content>
  `,
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [NgFor],
})
export class UiTabsetComponent implements AfterContentInit {
  @ContentChildren(UiTabComponent) tabList: QueryList<UiTabComponent>;
  @Input({ transform: booleanAttribute }) @HostBinding('class.full-width') fullWidth = false;
  @Output() changeTab = new EventEmitter<UiTabComponent>();

  get tabs(): UiTabComponent[] {
    return this.tabList ? this.tabList.toArray() : [];
  }

  ngAfterContentInit(): void {
    const tabs = this.tabs;
    if (tabs.length && !tabs.some((tab) => tab.active)) tabs[0].active = true;
  }

  selectTab(tab: UiTabComponent): void {
    if (tab.disabled) return;
    this.tabs.forEach((other) => (other.active = other === tab));
    this.changeTab.emit(tab);
  }
}
