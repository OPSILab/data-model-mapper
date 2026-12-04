import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';
import { ConfigService } from './config.service';

/** How the lists of the GUI (mapper records, sources, schemas) are shown: a table, or cards in a grid. */
export type ViewMode = 'table' | 'cards';

const STORAGE_KEY = 'dmm.viewMode';

/* The default comes from assets/config.json (data_model_mapper.defaultView: "table" or "cards"; "table" when not set),
 * the choice of the user (the switch in the header) stays in this browser. The storage can be unavailable (private
 * modes, blocked cookies): then the choice lasts until the page is reloaded. */
@Injectable({ providedIn: 'root' })
export class ViewModeService {
  private readonly mode$: BehaviorSubject<ViewMode>;

  constructor(configService: ConfigService) {
    this.mode$ = new BehaviorSubject<ViewMode>(this.stored() || this.valid(configService.config?.data_model_mapper?.defaultView) || 'table');
  }

  get mode(): ViewMode {
    return this.mode$.value;
  }

  onChange(): Observable<ViewMode> {
    return this.mode$.asObservable();
  }

  set(mode: ViewMode): void {
    if (!this.valid(mode) || mode === this.mode$.value) return;
    try {
      localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // not kept: only for this page
    }
    this.mode$.next(mode);
  }

  private stored(): ViewMode | undefined {
    try {
      return this.valid(localStorage.getItem(STORAGE_KEY));
    } catch {
      return undefined;
    }
  }

  private valid(value: unknown): ViewMode | undefined {
    return value === 'table' || value === 'cards' ? value : undefined;
  }
}
