/**
 * @license
 * Copyright Akveo. All Rights Reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 */
import { BrowserModule } from '@angular/platform-browser';
import { NgModule } from '@angular/core';
import { HTTP_INTERCEPTORS, HttpClient, provideHttpClient, withInterceptorsFromDi, withXhr } from '@angular/common/http';
import { ReactiveFormsModule } from '@angular/forms';
import { TranslateModule, TranslateLoader } from '@ngx-translate/core';
import { TranslateHttpLoader } from '@ngx-translate/http-loader';
import { AbstractSecurityStorage, DefaultLocalStorageService, StsConfigLoader, provideAuth } from 'angular-auth-oidc-client';
import { ThemeModule } from './@theme/theme.module';
import { UiModule } from './ui';
import { AppComponent } from './app.component';
import { AppRoutingModule } from './app-routing.module';
import { CONFIG_PROVIDERS, ConfigService } from './services/config.service';
import { ErrorDialogModule } from './pages/error-dialog/error-dialog.module';
import { TokenInterceptor } from './auth/services/token.interceptor';
import { ConfigSettingsStsLoader } from './auth/model/oidc';
import { LoginModule } from './auth/login/login.module';
import { AppConfig } from './model/appConfig';

export function createTranslateLoader(http: HttpClient): TranslateHttpLoader {
  return new TranslateHttpLoader(http, './assets/i18n/', '.json');
}

@NgModule({
  declarations: [AppComponent],
  imports: [
    BrowserModule,
    AppRoutingModule,
    TranslateModule.forRoot({
      defaultLanguage: 'en',
      loader: {
        provide: TranslateLoader,
        useFactory: createTranslateLoader,
        deps: [HttpClient],
      },
    }),
    ThemeModule,
    UiModule,
    LoginModule,
    ErrorDialogModule,
    ReactiveFormsModule,
  ],
  providers: [
    // the requests through XMLHttpRequest, as with HttpClientModule
    provideHttpClient(withInterceptorsFromDi(), withXhr()),
    // assets/config.json loaded before the first component
    ...CONFIG_PROVIDERS,
    // The Keycloak login (angular-auth-oidc-client): its configuration read from assets/config.json when the login
    // is first checked (see auth/model/oidc.ts, auth/services/auth.service.ts); the tokens in localStorage, shared
    // by the tabs (as with the previous library).
    provideAuth({
      loader: {
        provide: StsConfigLoader,
        useFactory: (config: ConfigService) =>
          new ConfigSettingsStsLoader(() => ({ auth: (config.config as AppConfig).system.auth, dmmGuiUrl: (config.config as AppConfig).system.dmmGuiUrl })),
        deps: [ConfigService],
      },
    }),
    { provide: AbstractSecurityStorage, useClass: DefaultLocalStorageService },
    {
      provide: HTTP_INTERCEPTORS,
      useClass: TokenInterceptor,
      multi: true,
    },
  ],
  bootstrap: [AppComponent],
})
export class AppModule {}
