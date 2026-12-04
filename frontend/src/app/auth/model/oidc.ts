import { LogLevel, OpenIdConfiguration, StsConfigLoader } from 'angular-auth-oidc-client';
import { Observable, of } from 'rxjs';

// The Keycloak login (OIDC authorization code flow with PKCE, angular-auth-oidc-client), configured from
// assets/config.json at runtime: system.auth (idmHost, authRealm, clientId, disableAuth) and system.dmmGuiUrl.

// The claims of the Keycloak access token used by the GUI.
export class UserClaims {
  email?: string;
  email_verified?: boolean;
  family_name?: string;
  given_name?: string;
  locale?: string;
  name?: string;
  preferred_username?: string;
  picture?: string;
  sub?: string;
  updated_at?: string;
  roles?: string[];
  realm_access?: {
    roles: string[];
  };
  resource_access?: any;
}

export interface AuthSettings {
  idmHost: string;
  authRealm: string;
  clientId: string;
  disableAuth?: string | boolean;
  /** with the login enabled: the GUI opens without login, as a guest (the records shared, read only); the login from
   * the button in the header. The backend must allow it too (authConfig.allowAnonymous). */
  allowAnonymous?: string | boolean;
}

/** system.auth.disableAuth: "true" (or true) = no login. */
export function authDisabled(auth: AuthSettings | undefined): boolean {
  return String(auth?.disableAuth).toLowerCase() === 'true';
}

/** system.auth.allowAnonymous: "true" (or true) = guests allowed (with the login enabled). */
export function guestsAllowed(auth: AuthSettings | undefined): boolean {
  return !authDisabled(auth) && String(auth?.allowAnonymous).toLowerCase() === 'true';
}

/**
 * The urls of the realm: `realm` (the issuer of the tokens: {idmHost}/realms/{authRealm}) and `endpoints` (its
 * openid-connect endpoints: auth, token, logout, certs).
 */
export function keycloakUrls(auth: AuthSettings | undefined): { realm: string; endpoints: string } {
  const host = String(auth?.idmHost || '').replace(/\/+$/, '');
  const realm = host && auth?.authRealm ? `${host}/realms/${auth.authRealm}` : '';
  return { realm, endpoints: realm ? `${realm}/protocol/openid-connect` : '' };
}

/**
 * The configuration of the login. The endpoints are given (the library still reads the .well-known document of the
 * realm when the login starts; its issuer is not compared with the url). Keycloak sends the user back
 * to {dmmGuiUrl}/login/loginPopup, as before (nothing to change in the Keycloak client), and to {dmmGuiUrl}/login
 * after the logout.
 */
export function oidcConfig(auth: AuthSettings, dmmGuiUrl: string): OpenIdConfiguration {
  const { realm, endpoints } = keycloakUrls(auth);
  const app = String(dmmGuiUrl || '').replace(/\/+$/, '');
  return {
    configId: 'keycloak',
    authority: realm,
    authWellknownEndpoints: {
      issuer: realm,
      authorizationEndpoint: `${endpoints}/auth`,
      tokenEndpoint: `${endpoints}/token`,
      userInfoEndpoint: `${endpoints}/userinfo`,
      endSessionEndpoint: `${endpoints}/logout`,
      jwksUri: `${endpoints}/certs`,
      revocationEndpoint: `${endpoints}/revoke`,
      introspectionEndpoint: `${endpoints}/token/introspect`,
    },
    strictIssuerValidationOnWellKnownRetrievalOff: true,
    clientId: auth.clientId,
    responseType: 'code',
    scope: 'openid',
    redirectUrl: `${app}/login/loginPopup`,
    postLogoutRedirectUri: `${app}/login`,
    // the access token renewed with the refresh token before it expires, while the GUI is open
    silentRenew: true,
    useRefreshToken: true,
    renewTimeBeforeTokenExpiresInSeconds: 30,
    disableRefreshTokenOfflineAccessScopeWarning: true,
    // the user is read from the access token: no request to userinfo
    autoUserInfo: false,
    // Keycloak logout: with client_id as well (accepted also without id_token_hint)
    customParamsEndSessionRequest: { client_id: auth.clientId },
    logLevel: LogLevel.Warn,
  };
}

/** Gives the library the configuration once assets/config.json is loaded (read when the login is first checked). */
export class ConfigSettingsStsLoader implements StsConfigLoader {
  constructor(private settings: () => { auth: AuthSettings; dmmGuiUrl: string }) {}

  loadConfigs(): Observable<OpenIdConfiguration[]> {
    const { auth, dmmGuiUrl } = this.settings();
    return of([oidcConfig(auth, dmmGuiUrl)]);
  }
}

/** The claims of a JWT (not verified: only to read them), undefined if it is not one. */
export function decodeJwtPayload<T = any>(token: string | null | undefined): T | undefined {
  try {
    const part = String(token || '').split('.')[1];
    if (!part) return undefined;
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    return payload && typeof payload === 'object' ? payload : undefined;
  } catch {
    return undefined;
  }
}
