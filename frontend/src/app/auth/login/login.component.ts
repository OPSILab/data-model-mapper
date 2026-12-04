import { ChangeDetectionStrategy, Component, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { saveReturnUrl, takeReturnUrl } from '../services/return-url';

/**
 * /login (also where Keycloak sends the user after the logout): straight to the Keycloak login, as before; the
 * page shows the login choices meanwhile (and the button, if the redirect does not happen). Logged in already, or
 * login disabled: to the page asked (?redirectAfterLogin=/pages/...&other=params) or the home page.
 */
@Component({
  standalone: false,
  selector: 'login',
  styleUrls: ['./login.component.scss'],
  templateUrl: './login.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class LoginComponent implements OnInit {
  constructor(private authService: AuthService, private route: ActivatedRoute, private router: Router) {}

  ngOnInit(): void {
    rememberRedirectAfterLogin(this.route.snapshot.queryParams);
    if (!this.authService.enabled) {
      this.router.navigateByUrl(takeReturnUrl(), { replaceUrl: true });
      return;
    }
    this.authService.isAuthenticated().subscribe((authenticated) => {
      // guests allowed (also after the logout, which comes back here): the GUI as a guest, the login from the header
      if (authenticated || this.authService.guestsAllowed) this.router.navigateByUrl(takeReturnUrl(), { replaceUrl: true });
      else this.authService.login();
    });
  }

  login(): void {
    this.authService.login();
  }
}

/** ?redirectAfterLogin=/pages/x&a=b: /pages/x?a=b opened after the login. */
export function rememberRedirectAfterLogin(queryParams: Record<string, string>): void {
  const { redirectAfterLogin, code, state, session_state, iss, ...others } = queryParams || {};
  if (!redirectAfterLogin) return;
  const query = new URLSearchParams(others).toString();
  saveReturnUrl(redirectAfterLogin + (query ? (redirectAfterLogin.includes('?') ? '&' : '?') + query : ''));
}
