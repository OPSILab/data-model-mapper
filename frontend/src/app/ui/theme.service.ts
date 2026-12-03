import { Inject, Injectable } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { BehaviorSubject, Observable } from 'rxjs';

export interface ThemeChange {
  name: string;
  previous?: string;
}

/**
 * The colour theme of the GUI: the class theme-<name> on <body>, which sets the css variables of the theme
 * (ui/styles/_themes.scss). Cold at the start, as before.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  static readonly THEMES = ['default', 'dmm', 'dark', 'corporate', 'cold'];
  static readonly DEFAULT = 'cold';

  private change$: BehaviorSubject<ThemeChange>;

  constructor(@Inject(DOCUMENT) private document: Document) {
    this.change$ = new BehaviorSubject<ThemeChange>({ name: ThemeService.DEFAULT });
    this.apply(ThemeService.DEFAULT);
  }

  get currentTheme(): string {
    return this.change$.value.name;
  }

  changeTheme(name: string): void {
    if (!ThemeService.THEMES.includes(name) || name === this.currentTheme) return;
    const previous = this.currentTheme;
    this.apply(name, previous);
    this.change$.next({ name, previous });
  }

  onThemeChange(): Observable<ThemeChange> {
    return this.change$.asObservable();
  }

  private apply(name: string, previous?: string): void {
    const body = this.document.body;
    if (previous) body.classList.remove(`theme-${previous}`);
    ThemeService.THEMES.forEach((theme) => theme !== name && body.classList.remove(`theme-${theme}`));
    body.classList.add(`theme-${name}`);
    // the colours of the page content (styles.scss: ui-layout-column), as AppComponent set them
    const root = this.document.documentElement.style;
    if (name === 'dark') {
      root.setProperty('--main-bg-color', '#000000');
      root.setProperty('--main-text-color', '#FFFFFF');
    } else {
      root.setProperty('--main-bg-color', '#ffffffff');
      root.setProperty('--main-text-color', '#003344');
    }
  }
}
