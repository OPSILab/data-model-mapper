import { Injectable } from '@angular/core';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot } from '@angular/router';
import { map, tap } from 'rxjs/operators';
import { AuthService } from './auth.service';
import { saveReturnUrl } from './return-url';

// The pages of the GUI: not logged in → to the Keycloak login (/login/loginPopup) and back to the page asked. With guests
// allowed (system.auth.allowAnonymous) every page opens: the login is checked (who was logged in stays), not asked.
@Injectable({
  providedIn: 'root',
})
export class AuthGuard {
  constructor(private authService: AuthService, private router: Router) {}

  canActivate(route?: ActivatedRouteSnapshot, state?: RouterStateSnapshot) {
    if (!this.authService.enabled) return true;
    if (this.authService.guestsAllowed) return this.authService.isAuthenticated().pipe(map(() => true));
    return this.authService.isAuthenticated().pipe(
      tap((authenticated) => {
        if (!authenticated) {
          if (state?.url) saveReturnUrl(state.url);
          this.router.navigateByUrl('/login/loginPopup');
        }
      }),
    );
  }
}
