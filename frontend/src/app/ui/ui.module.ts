import { NgModule } from '@angular/core';
import { UiIconComponent } from './icon/icon.component';
import {
  UiCardBackComponent, UiCardBodyComponent, UiCardComponent, UiCardFooterComponent, UiCardFrontComponent, UiCardHeaderComponent,
  UiRevealCardComponent,
} from './card/card.component';
import { UiButtonDirective } from './button/button.directive';
import { UiInputDirective } from './input/input.directive';
import { UiOptionComponent, UiOptionListComponent, UiSelectComponent, UiSelectLabelComponent } from './select/select.component';
import { UiCheckboxComponent } from './checkbox/checkbox.component';
import { UiSpinnerDirective } from './spinner/spinner.directive';
import { UiTooltipDirective } from './tooltip/tooltip.directive';
import { UiTabComponent, UiTabsetComponent } from './tabset/tabset.component';
import { UiUserComponent } from './user/user.component';
import { UiActionComponent, UiActionsComponent } from './actions/actions.component';
import { UiMenuComponent } from './menu/menu';
import { UiContextMenuDirective } from './menu/context-menu.directive';
import {
  UiLayoutColumnComponent, UiLayoutComponent, UiLayoutFooterComponent, UiLayoutHeaderComponent, UiSidebarComponent,
} from './layout/layout';
import { UiDialogService } from './dialog/dialog';
import { UiPagerComponent } from './pager/pager.component';

/**
 * The components of the GUI (in-house, no UI library): cards, buttons, inputs, selects, checkboxes, tabs, tooltips,
 * spinners, the page frame and the menus; with the dialogs (UiDialogService). The look comes from the theme
 * variables (styles/_themes.scss) and styles/ui.scss.
 */
const UI = [
  UiIconComponent,
  UiCardComponent,
  UiCardHeaderComponent,
  UiCardBodyComponent,
  UiCardFooterComponent,
  UiCardFrontComponent,
  UiCardBackComponent,
  UiRevealCardComponent,
  UiButtonDirective,
  UiInputDirective,
  UiSelectComponent,
  UiSelectLabelComponent,
  UiOptionListComponent,
  UiOptionComponent,
  UiCheckboxComponent,
  UiSpinnerDirective,
  UiTooltipDirective,
  UiTabsetComponent,
  UiTabComponent,
  UiUserComponent,
  UiActionsComponent,
  UiActionComponent,
  UiMenuComponent,
  UiContextMenuDirective,
  UiLayoutComponent,
  UiLayoutHeaderComponent,
  UiLayoutFooterComponent,
  UiLayoutColumnComponent,
  UiSidebarComponent,
  UiPagerComponent,
];

@NgModule({
  imports: UI,
  exports: UI,
  providers: [UiDialogService],
})
export class UiModule {}
