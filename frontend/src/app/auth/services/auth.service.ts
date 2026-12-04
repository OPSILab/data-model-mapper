import { Injectable } from '@angular/core';
import { OidcSecurityService } from 'angular-auth-oidc-client';
import { Observable, defer, of } from 'rxjs';
import { catchError, distinctUntilChanged, map, shareReplay, switchMap, take } from 'rxjs/operators';
import { ConfigService } from '../../services/config.service';
import { AppConfig } from '../../model/appConfig';
import { UserClaims, authDisabled, decodeJwtPayload, guestsAllowed, keycloakUrls } from '../model/oidc';
import { saveReturnUrl } from './return-url';

/**
 * The Keycloak login of the GUI (on angular-auth-oidc-client): what the guard, the interceptor and the pages need.
 * With system.auth.disableAuth "true" nothing is asked to Keycloak: nobody is logged in, every page opens.
 *
 * The login is checked once per page load (checkAuth): on /login/loginPopup it exchanges the code Keycloak sent
 * back for the tokens; elsewhere it reads the tokens stored (localStorage: shared by the tabs). While the GUI is open
 * the access token is renewed with the refresh token before it expires; when that is no longer possible (Keycloak
 * session ended) the user is logged out, and the next page goes to the Keycloak login.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  // Built at the first use, not in the constructor: the interceptor (so this service) is created by the request that
  // loads assets/config.json, before the settings are there.
  private check$?: Observable<boolean>;
  private auth$?: Observable<boolean>;

  constructor(private oidc: OidcSecurityService, private config: ConfigService) {
    // the token stored by the previous login library (Nebular), no longer read
    try {
      localStorage.removeItem('auth_app_token');
    } catch {
      /* no storage */
    }
  }

  private get auth() {
    return (this.config.config as AppConfig)?.system?.auth;
  }

  /** The login is required (system.auth.disableAuth not "true"). */
  get enabled(): boolean {
    return !!this.config.config && !authDisabled(this.auth);
  }

  /** Guests allowed (system.auth.allowAnonymous): no redirect to Keycloak, the login from the header. */
  get guestsAllowed(): boolean {
    return !!this.config.config && guestsAllowed(this.auth);
  }

  /** A guest now: the login enabled, guests allowed, nobody logged in. The GUI is read only (save, modify, delete: no). */
  get guest$(): Observable<boolean> {
    if (!this.guestsAllowed) return of(false);
    return this.authenticated$.pipe(map((authenticated) => !authenticated));
  }

  /** A shared record with the login enabled: of nobody (user "shared") or shared by its user with the others. */
  isShared(record: { user?: string; sharedWithUsers?: boolean } | null | undefined): boolean {
    return this.enabled && (record?.user === 'shared' || !!record?.sharedWithUsers);
  }

  /** Read only for the user logged in: not his (own false from the backend: shared, or shared by another user). */
  isReadOnly(record: { user?: string; own?: boolean } | null | undefined): boolean {
    if (!this.enabled || !record) return false;
    return record.own !== undefined ? record.own === false : record.user === 'shared';
  }

  /** The user logged in can share it with the other users: his own (not of "shared"), the login enabled. */
  canShare(record: { user?: string; own?: boolean } | null | undefined): boolean {
    return this.enabled && !!record?.own && record.user !== 'shared';
  }

  /** The login checked (true: logged in at the start); every caller shares the same check. */
  private get checked$(): Observable<boolean> {
    return (this.check$ ??= defer(() => this.oidc.checkAuth()).pipe(
      map((result) => {
        if (result?.errorMessage) console.error('Login:', result.errorMessage);
        return !!result?.isAuthenticated;
      }),
      catchError((error) => {
        console.error('Login check failed', error);
        return of(false);
      }),
      shareReplay({ bufferSize: 1, refCount: false }),
    ));
  }

  /** Whether someone is logged in, now and at every change (logout, renewal failed). */
  get authenticated$(): Observable<boolean> {
    if (!this.enabled) return of(false);
    return (this.auth$ ??= this.checked$.pipe(
      switchMap(() => this.oidc.isAuthenticated$.pipe(map((result) => !!result?.isAuthenticated))),
      catchError(() => of(false)),
      distinctUntilChanged(),
      shareReplay({ bufferSize: 1, refCount: false }),
    ));
  }

  /** The claims of the access token of the user logged in (null: nobody), at every login change. */
  get claims$(): Observable<UserClaims | null> {
    return this.authenticated$.pipe(map((authenticated) => (authenticated ? decodeJwtPayload<UserClaims>(this.accessTokenNow()) ?? null : null)));
  }

  /** Whether someone is logged in now (after the login has been checked). */
  isAuthenticated(): Observable<boolean> {
    return this.authenticated$.pipe(take(1));
  }

  /** The access token of the user logged in (null: nobody), once the login has been checked. */
  accessToken(): Observable<string | null> {
    if (!this.enabled) return of(null);
    return this.checked$.pipe(
      take(1),
      switchMap(() => this.oidc.getAccessToken()),
      map((token) => token || null),
      catchError(() => of(null)),
    );
  }

  /** The access token now, without waiting (null: nobody, or the login not checked yet). */
  accessTokenNow(): string | null {
    if (!this.enabled) return null;
    let token: string | null = null;
    try {
      this.oidc
        .getAccessToken()
        .pipe(take(1))
        .subscribe((value) => (token = value || null))
        .unsubscribe();
    } catch {
      token = null;
    }
    return token;
  }

  /** To the Keycloak login page; back on /login/loginPopup, then on returnUrl (a path of the GUI) when given. */
  login(returnUrl?: string): void {
    if (returnUrl) saveReturnUrl(returnUrl);
    this.oidc.authorize();
  }

  /** Logged out here and on Keycloak, then back to {dmmGuiUrl}/login. */
  logout(): Observable<unknown> {
    return this.oidc.logoff();
  }

  /** The requests to Keycloak itself (token, certificates): no Bearer token added, never waiting for the login. */
  isKeycloakUrl(url: string): boolean {
    if (url.indexOf('/openid-connect/token') > -1) return true;
    const { realm } = keycloakUrls(this.auth);
    return !!realm && url.startsWith(realm + '/');
  }
}
