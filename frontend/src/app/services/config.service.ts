import { EnvironmentProviders, Injectable, inject, provideAppInitializer } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

/* Replaces ngx-configure (NgxConfigureService) and @ngx-config/core: both abandoned, with peers pinned to old Angular
 * versions. They did one thing: load assets/config.json before the app starts and expose it (`config`), which is
 * all this does (as in the frontend of the Query Engine Suite). `getSettings()` as in @ngx-config/core. */
@Injectable({ providedIn: 'root' })
export class ConfigService {
  config: any;

  constructor(private readonly http: HttpClient) {}

  async init(endpoint = 'assets/config.json'): Promise<any> {
    try {
      return (this.config = await firstValueFrom(this.http.get(endpoint)));
    } catch (error) {
      throw new Error('Configuration not loaded from ' + endpoint + ': ' + (error?.message || error));
    }
  }

  getSettings(key?: string | string[], defaultValue?: any): any {
    if (!key || (Array.isArray(key) && !key[0])) return this.config;
    const paths: string[] = Array.isArray(key) ? key : key.split('.');
    const result = paths.reduce((acc: any, current: string) => acc && acc[current], this.config);
    if (result !== undefined) return result;
    if (defaultValue !== undefined) return defaultValue;
    throw new Error(`No setting found with the specified key [${paths.join('/')}]!`);
  }
}

// assets/config.json loaded before the first component (relative to the base href, as ngx-configure did)
export const CONFIG_PROVIDERS: EnvironmentProviders[] = [provideAppInitializer(() => inject(ConfigService).init('assets/config.json'))];
