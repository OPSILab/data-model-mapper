import { ChangeDetectionStrategy, Component, HostBinding, Input, ViewEncapsulation, booleanAttribute } from '@angular/core';
import { NgIf } from '@angular/common';
import { DomSanitizer, SafeStyle } from '@angular/platform-browser';

/** <ui-user [name] [title] [picture] size showTitle onlyPicture>: a user (or a label) with a round picture. */
@Component({
  selector: 'ui-user',
  template: `
    <div class="user-container">
      <div *ngIf="picture" class="user-picture image" [style.background-image]="pictureStyle"></div>
      <div *ngIf="!picture" class="user-picture initials" [style.background-color]="color">
        <ng-container *ngIf="showInitials"> {{ initials }} </ng-container>
      </div>
      <div class="info-container">
        <div *ngIf="showName && name" class="user-name">{{ name }}</div>
        <div *ngIf="showTitle && title" class="user-title">{{ title }}</div>
      </div>
    </div>
  `,
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [NgIf],
})
export class UiUserComponent {
  @Input() name = '';
  @Input() title = '';
  @Input() color = '';
  @Input() size = 'medium';
  @Input() shape = 'round';
  @Input({ transform: booleanAttribute }) showName = true;
  @Input({ transform: booleanAttribute }) showTitle = true;
  @Input({ transform: booleanAttribute }) showInitials = true;

  /** Only the picture: no name, no title. */
  @Input({ transform: booleanAttribute }) set onlyPicture(value: boolean) {
    this.showName = this.showTitle = !value;
  }

  pictureStyle: SafeStyle | null = null;
  private pictureValue = '';

  constructor(private sanitizer: DomSanitizer) {}

  @Input() set picture(value: string) {
    this.pictureValue = value || '';
    this.pictureStyle = value ? this.sanitizer.bypassSecurityTrustStyle(`url(${value})`) : null;
  }
  get picture(): string {
    return this.pictureValue;
  }

  @HostBinding('class') get classes(): string {
    return `size-${this.size} shape-${this.shape}`;
  }

  get initials(): string {
    return (this.name || '')
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0].toUpperCase())
      .join('');
  }
}
