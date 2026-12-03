import { ChangeDetectionStrategy, Component, Input, ViewEncapsulation } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ICONS } from './icons';

/** <ui-icon icon="home-outline">: an icon of icons.ts, sized by the font size, coloured by the text colour. */
@Component({
  selector: 'ui-icon',
  template: '',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[innerHTML]': 'svg' },
})
export class UiIconComponent {
  svg: SafeHtml = '';

  constructor(private sanitizer: DomSanitizer) {}

  @Input() set icon(name: string) {
    const svg = ICONS[name];
    if (name && !svg) console.warn(`ui-icon: unknown icon "${name}" (add it to ui/icon/icons.ts)`);
    // icons.ts is ours: trusted markup
    this.svg = svg ? this.sanitizer.bypassSecurityTrustHtml(svg) : '';
  }

  /** The icon pack, as in Nebular templates: one pack only, ignored. */
  @Input() pack: string;
}
