import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  standalone: false,
  selector: 'ngx-one-column-layout',
  styleUrls: ['./one-column.layout.scss'],
  template: `
    <ui-layout windowMode>
      <ui-layout-header fixed>
        <ngx-header></ngx-header>
      </ui-layout-header>

      <ui-sidebar class="menu-sidebar" tag="menu-sidebar" responsive>
        <ng-content select="ui-menu"></ng-content>
      </ui-sidebar>

      <ui-layout-column>
        <ng-content select="router-outlet"></ng-content>
      </ui-layout-column>

      <ui-layout-footer fixed>
        <ngx-footer></ngx-footer>
      </ui-layout-footer>
    </ui-layout>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class OneColumnLayoutComponent {}
