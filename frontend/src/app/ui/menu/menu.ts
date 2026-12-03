import { ChangeDetectionStrategy, Component, EventEmitter, Injectable, Input, Output, ViewEncapsulation } from '@angular/core';
import { NgFor, NgIf } from '@angular/common';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { Subject } from 'rxjs';
import { UiIconComponent } from '../icon/icon.component';

export interface UiMenuItem {
  title: string;
  link?: string;
  url?: string;
  icon?: string;
  hidden?: boolean;
  data?: any;
}

export interface UiMenuItemClick {
  item: UiMenuItem;
  tag?: string;
}

/** The clicks on the items of the menus (the context menu of the user in the header). */
@Injectable({ providedIn: 'root' })
export class UiMenuService {
  private click$ = new Subject<UiMenuItemClick>();

  onItemClick() {
    return this.click$.asObservable();
  }

  itemClicked(item: UiMenuItem, tag?: string): void {
    this.click$.next({ item, tag });
  }
}

/** <ui-menu [items]>: a vertical menu (the sidebar, the context menus); router links, urls or plain items. */
@Component({
  selector: 'ui-menu',
  template: `
    <ul class="menu-items">
      <ng-container *ngFor="let item of items">
        <li *ngIf="!item.hidden" class="menu-item">
          <a *ngIf="item.link" [routerLink]="item.link" routerLinkActive="active" [attr.title]="item.title" (click)="clicked(item)">
            <ui-icon *ngIf="item.icon" class="menu-icon" [icon]="item.icon"></ui-icon>
            <span class="menu-title">{{ item.title }}</span>
          </a>
          <a *ngIf="item.url && !item.link" [attr.href]="item.url" [attr.title]="item.title" (click)="clicked(item)">
            <ui-icon *ngIf="item.icon" class="menu-icon" [icon]="item.icon"></ui-icon>
            <span class="menu-title">{{ item.title }}</span>
          </a>
          <a *ngIf="!item.url && !item.link" href="#" [attr.title]="item.title" (click)="$event.preventDefault(); clicked(item)">
            <ui-icon *ngIf="item.icon" class="menu-icon" [icon]="item.icon"></ui-icon>
            <span class="menu-title">{{ item.title }}</span>
          </a>
        </li>
      </ng-container>
    </ul>
  `,
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [NgFor, NgIf, RouterLink, RouterLinkActive, UiIconComponent],
})
export class UiMenuComponent {
  @Input() items: UiMenuItem[] = [];
  @Input() tag: string;
  @Output() itemClick = new EventEmitter<UiMenuItem>();

  constructor(private menuService: UiMenuService) {}

  clicked(item: UiMenuItem): void {
    this.itemClick.emit(item);
    this.menuService.itemClicked(item, this.tag);
  }
}
