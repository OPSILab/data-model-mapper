import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';

import { map, takeUntil } from 'rxjs/operators';
import { Subject } from 'rxjs';
import { TranslateService } from '@ngx-translate/core';
import { OidcUserInformationService } from '../../../auth/services/oidc-user-information.service';
import { UserClaims } from '../../../auth/model/oidc';
import { ConfigService } from '../../../services/config.service';
import { AppConfig } from '../../../model/appConfig';
import { ThemeService, UiSidebarService } from '../../../ui';
import { ViewMode, ViewModeService } from '../../../services/view-mode.service';
import { AuthService } from '../../../auth/services/auth.service';
import { Router } from '@angular/router';

@Component({
  standalone: false,
  selector: 'ngx-header',
  styleUrls: ['./header.component.scss'],
  templateUrl: './header.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HeaderComponent implements OnInit, OnDestroy {
  private destroy$: Subject<void> = new Subject<void>();
  userPictureOnly = false;
  user;
  private config: AppConfig;

  themes = [
    {
      value: 'default',
      name: 'Light',
    },
    {
      value: 'dmm',
      name: 'DMM',
    },
    {
      value: 'dark',
      name: 'Dark',
    },
    {
      value: 'corporate',
      name: 'Corporate',
    },
    {
      value: 'cold',
      name: 'Cold',
    },
  ];

  currentTheme = 'dmm';

  viewMode: ViewMode = 'table';

  loggedUserMenu = [
    { title: 'Profile', link: 'pages/account' },
    { title: 'Help', link: 'pages/account' },
  ];
  userMenu = [{ title: 'Log in', link: '/login' }];

  public languages = [];
  public userLanguage: string;
  help: any;

  constructor(
    private sidebarService: UiSidebarService,
    private themeService: ThemeService,
    private translateService: TranslateService,
    private userService: OidcUserInformationService,
    private cdr: ChangeDetectorRef,
    private configService: ConfigService,
    private viewModeService: ViewModeService,
    private authService: AuthService,
    private router: Router,
  ) {
    this.config = this.configService.config as AppConfig;
    this.help = this.config.data_model_mapper.helpUrl || 'https://beopen-project.github.io/data-model-mapper/';
  }

  ngOnInit(): void {
    const lan = this.config.i18n.languages;

    this.userLanguage = this.config.i18n.locale;

    lan.forEach((x) => {
      const f = x;
      this.languages.push({ lan: x, flag: f, picture: `assets/flags/${f}.svg` });
    });

    this.loggedUserMenu.push({ title: this.translateService.instant('login.logout_button') as string, link: '' });
    this.currentTheme = this.themeService.currentTheme;
    this.userService
      .onUserChange()
      .pipe(takeUntil(this.destroy$))
      .subscribe((user: UserClaims) => {
        this.user = user;
        this.cdr.markForCheck();
      });

    // only the picture of the user under 1200px (as before)
    this.onResize();
    window.addEventListener('resize', this.onResize);

    this.viewModeService
      .onChange()
      .pipe(takeUntil(this.destroy$))
      .subscribe((mode) => {
        this.viewMode = mode;
        this.cdr.markForCheck();
      });

    this.themeService
      .onThemeChange()
      .pipe(
        map(({ name }) => name),
        takeUntil(this.destroy$),
      )
      .subscribe((themeName) => {
        this.currentTheme = themeName;
        this.cdr.markForCheck();
      });
  }

  private onResize = (): void => {
    const pictureOnly = window.innerWidth < 1200;
    if (pictureOnly !== this.userPictureOnly) {
      this.userPictureOnly = pictureOnly;
      this.cdr.markForCheck();
    }
  };

  ngOnDestroy(): void {
    window.removeEventListener('resize', this.onResize);
    this.destroy$.next();
    this.destroy$.complete();
  }

  getDefLang() {
    return this.translateService.getDefaultLang();
  }

  changeLang(event) {
    this.translateService.use(event);
  }

  get authEnabled(): boolean {
    return this.authService.enabled;
  }

  // to the Keycloak login, back on this page
  login(): void {
    this.authService.login(this.router.url);
  }

  setViewMode(mode: ViewMode): void {
    this.viewModeService.set(mode);
  }

  changeTheme(themeName: string): void {
    this.themeService.changeTheme(themeName);
  }

  toggleSidebar(): boolean {
    this.sidebarService.toggle(true, 'menu-sidebar');
    return false;
  }

  navigateHome(): boolean {
    return false;
  }
}
