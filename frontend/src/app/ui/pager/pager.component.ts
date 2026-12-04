import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { UiButtonDirective } from '../button/button.directive';

/** <ui-pager [page]="1" [pages]="5" (pageChange)="...">: the pages of a list shown as cards (as the pager of the tables). */
@Component({
  selector: 'ui-pager',
  imports: [UiButtonDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (pages > 1) {
      <nav class="ui-pager" aria-label="pages">
        <button uiButton ghost size="small" status="primary" [disabled]="page <= 1" (click)="pageChange.emit(page - 1)" aria-label="previous page">
          <i class="material-icons">chevron_left</i>
        </button>
        @for (item of numbers; track $index) {
          @if (item) {
            <button uiButton size="small" status="primary" [appearance]="item === page ? 'filled' : 'ghost'"
              [attr.aria-current]="item === page ? 'page' : null" (click)="pageChange.emit(item)">{{ item }}</button>
          } @else {
            <span class="ui-pager-gap">…</span>
          }
        }
        <button uiButton ghost size="small" status="primary" [disabled]="page >= pages" (click)="pageChange.emit(page + 1)" aria-label="next page">
          <i class="material-icons">chevron_right</i>
        </button>
      </nav>
    }
  `,
  styles: [`
    .ui-pager { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 0.25rem; margin-top: 1rem; }
    .ui-pager button { min-width: 2.25rem; }
    .ui-pager .material-icons { font-size: 1.25rem; vertical-align: middle; }
    .ui-pager-gap { padding: 0 0.25rem; color: var(--text-hint-color); }
  `],
})
export class UiPagerComponent {
  @Input() page = 1;
  @Input() pages = 1;
  @Output() pageChange = new EventEmitter<number>();

  /** The page numbers around the current one, the first and the last; 0 for a gap. */
  get numbers(): number[] {
    const result: number[] = [];
    for (let page = 1; page <= this.pages; page++)
      if (page === 1 || page === this.pages || Math.abs(page - this.page) <= 1) result.push(page);
      else if (result[result.length - 1] !== 0) result.push(0);
    return result;
  }
}
