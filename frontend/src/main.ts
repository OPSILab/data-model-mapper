import { enableProdMode, provideZoneChangeDetection } from '@angular/core';
// platformBrowser (AOT) instead of platformBrowserDynamic: @angular/platform-browser-dynamic is deprecated from
// Angular 20 and the CLI builds AOT only (as in the frontend of the Query Engine Suite)
import { platformBrowser } from '@angular/platform-browser';

import { AppModule } from './app/app.module';
import { environment } from './environments/environment';

if (environment.production) {
  enableProdMode();
}

// zone.js change detection, as it has always been (Angular defaults to zoneless since 21; the components of the app
// rely on zone.js)
platformBrowser()
  .bootstrapModule(AppModule, {
    applicationProviders: [provideZoneChangeDetection()],
  })
  .catch((err) => console.error(err));
