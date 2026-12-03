/**
 * @license
 * Copyright Akveo. All Rights Reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 */
import { ChangeDetectionStrategy, Component, OnDestroy, OnInit } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ConfigService } from './services/config.service';
import { AppConfig } from './model/appConfig';
import { LoginService } from './auth/login/login.service';
import { ErrorDialogService } from './pages/error-dialog/error-dialog.service';
import { ThemeService, UiMenuService } from './ui';

@Component({
  standalone: false,
  selector: 'ngx-app',
  template: '<router-outlet></router-outlet>',
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class AppComponent implements OnInit, OnDestroy {
  private unsubscribe: Subject<void> = new Subject();

  constructor(
    private menuService: UiMenuService,
    private loginService: LoginService,
    private errorDialogService: ErrorDialogService,
    private translateService: TranslateService,
    private configService: ConfigService,
    themeService: ThemeService, // the theme of the start (Cold) applied
  ) {
    /******
     * Set either currentLocale on Local storage or locale in App config as current Translate language
     */
    this.translateService.use(localStorage.getItem('currentLocale') || (this.configService.config as AppConfig).i18n.locale);
  }

  onContecxtItemSelection(title: string): void {
    if (title === this.translateService.instant('login.logout_button')) {
      this.loginService.logout().catch((error) => this.errorDialogService.openErrorDialog(error));
    }
  }

  ngOnInit(): void {
    this.menuService
      .onItemClick()
      .pipe(takeUntil(this.unsubscribe))
      .subscribe((event) => {
        this.onContecxtItemSelection(event.item.title);
      });
  }

  ngOnDestroy(): void {
    this.unsubscribe.next();
    this.unsubscribe.complete();
  }
}
