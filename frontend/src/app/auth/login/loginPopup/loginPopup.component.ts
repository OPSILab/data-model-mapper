import { AfterViewInit, ChangeDetectionStrategy, Component, TemplateRef, ViewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { UiDialogService } from '../../../ui';
import { AuthService } from '../../services/auth.service';
import { takeReturnUrl } from '../../services/return-url';
import { rememberRedirectAfterLogin } from '../login.component';
import { UserClaims, decodeJwtPayload } from '../../model/oidc';

/**
 * /login/loginPopup: where the pages send who is not logged in (AuthGuard) and where Keycloak sends the user back
 * with the code (the redirect URI of the Keycloak client "dmm", unchanged). Back from Keycloak: the code exchanged
 * for the tokens (AuthService), then the page asked before the login, else the home page; the url with the code
 * (used once) replaced in the history. Not back from Keycloak: to the Keycloak login.
 */
@Component({
  standalone: false,
  selector: 'login-popup',
  styleUrls: ['./loginPopup.component.scss'],
  templateUrl: './loginPopup.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class LoginPopupComponent implements AfterViewInit {
  @ViewChild('errorDialog', { static: false })
  private errorDialogTemplateRef: TemplateRef<unknown>;

  constructor(
    private authService: AuthService,
    private route: ActivatedRoute,
    private router: Router,
    private dialogService: UiDialogService,
  ) {}

  ngAfterViewInit(): void {
    const queryParams = this.route.snapshot.queryParams;
    rememberRedirectAfterLogin(queryParams);
    if (!this.authService.enabled) {
      this.router.navigateByUrl(takeReturnUrl(), { replaceUrl: true });
      return;
    }
    this.authService.isAuthenticated().subscribe((authenticated) => {
      if (authenticated) {
        // who is logged in, as the previous login kept it
        const claims = decodeJwtPayload<UserClaims>(this.authService.accessTokenNow());
        if (claims?.preferred_username) localStorage.setItem('accountId', claims.preferred_username);
        if (claims?.email) localStorage.setItem('accountEmail', claims.email);
        this.router.navigateByUrl(takeReturnUrl(), { replaceUrl: true });
      } else if (queryParams['code'] || queryParams['error']) {
        // back from Keycloak without a login: no new attempt here (it could loop on Keycloak); the reason is in the console
        this.dialogService.open(this.errorDialogTemplateRef, {
          context: { error: { message: queryParams['error_description'] || queryParams['error'] || 'Login failed' } },
          closeOnBackdropClick: false,
          closeOnEsc: false,
        });
      } else {
        this.authService.login();
      }
    });
  }

  cancel = (): void => {
    this.router.navigateByUrl('/login');
  };
}
