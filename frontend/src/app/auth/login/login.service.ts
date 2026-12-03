import { Injectable } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { AuthService } from '../services/auth.service';

@Injectable({ providedIn: 'root' })
export class LoginService {
  constructor(private authService: AuthService, private translateService: TranslateService) {}

  /** Logged out here and on Keycloak (its logout page), then back to {dmmGuiUrl}/login. */
  logout = async (): Promise<void> => {
    localStorage.removeItem('accountId');
    localStorage.removeItem('accountEmail');
    if (!this.authService.enabled) return;
    this.authService.logout().subscribe({
      error: (error) => {
        console.error(error);
        window.alert(this.translateService.instant('login.logout_error'));
      },
    });
  };
}
