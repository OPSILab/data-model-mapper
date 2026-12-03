import {
  ApplicationRef, ChangeDetectionStrategy, Component, ComponentRef, EnvironmentInjector, Inject, Injectable, Injector,
  TemplateRef, Type, ViewEncapsulation, createComponent,
} from '@angular/core';
import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import { Observable, Subject } from 'rxjs';

export interface UiDialogConfig {
  /** Set on the component instance (component dialogs) or given to the template as its implicit value. */
  context: any;
  hasBackdrop: boolean;
  closeOnBackdropClick: boolean;
  closeOnEsc: boolean;
  /** Kept for the calls written for Nebular: a dialog taller than the window always scrolls. */
  hasScroll: boolean;
  autoFocus: boolean;
  dialogClass: string;
}

const DEFAULTS: UiDialogConfig = {
  context: undefined,
  hasBackdrop: true,
  closeOnBackdropClick: true,
  closeOnEsc: true,
  hasScroll: false,
  autoFocus: true,
  dialogClass: '',
};

/** The open dialog: close(result) closes it, onClose gives the result to the opener. */
export class UiDialogRef<T = any> {
  componentRef?: ComponentRef<T>;
  closed = false;
  private close$ = new Subject<any>();
  readonly onClose: Observable<any> = this.close$.asObservable();

  /** @internal */
  constructor(private dispose: () => void) {}

  close(result?: any): void {
    if (this.closed) return;
    this.closed = true;
    this.dispose();
    this.close$.next(result);
    this.close$.complete();
  }
}

/** Shows a template as a dialog: its implicit value is the context, dialogRef the dialog. */
@Component({
  selector: 'ui-dialog-template',
  template: '<ng-container *ngTemplateOutlet="template; context: templateContext"></ng-container>',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [NgTemplateOutlet],
})
export class UiDialogTemplateComponent {
  template: TemplateRef<any>;
  templateContext: any;
}

/**
 * Opens components and templates as modal dialogs over the page (with a backdrop, closed with Esc or a click on the
 * backdrop unless told otherwise). Provided by UiModule in each module that imports it, so a dialog opened from a
 * lazy module gets the services of that module.
 */
@Injectable()
export class UiDialogService {
  private static open: Array<{ ref: UiDialogRef; config: UiDialogConfig }> = [];
  private static escListening = false;

  constructor(
    private appRef: ApplicationRef,
    private injector: EnvironmentInjector,
    @Inject(DOCUMENT) private document: Document,
  ) {}

  open<T>(content: Type<T> | TemplateRef<any>, userConfig: Partial<UiDialogConfig> = {}): UiDialogRef<T> {
    const config: UiDialogConfig = { ...DEFAULTS, ...userConfig };
    const overlay = this.document.createElement('div');
    overlay.className = 'ui-dialog-overlay';
    if (config.hasBackdrop) {
      const backdrop = this.document.createElement('div');
      backdrop.className = 'overlay-backdrop';
      overlay.appendChild(backdrop);
    }
    const wrapper = this.document.createElement('div');
    wrapper.className = 'ui-dialog-wrapper';
    const pane = this.document.createElement('div');
    pane.className = `ui-dialog-pane ${config.dialogClass || ''}`.trim();
    pane.tabIndex = -1;
    wrapper.appendChild(pane);
    overlay.appendChild(wrapper);

    let componentRef: ComponentRef<any>;
    const ref = new UiDialogRef<T>(() => {
      UiDialogService.open = UiDialogService.open.filter((entry) => entry.ref !== ref);
      this.appRef.detachView(componentRef.hostView);
      componentRef.destroy();
      overlay.remove();
    });

    const elementInjector = Injector.create({ providers: [{ provide: UiDialogRef, useValue: ref }], parent: this.injector });
    if (content instanceof TemplateRef) {
      componentRef = createComponent(UiDialogTemplateComponent, { environmentInjector: this.injector, elementInjector });
      componentRef.instance.template = content;
      componentRef.instance.templateContext = { $implicit: config.context, dialogRef: ref };
    } else {
      componentRef = createComponent(content, { environmentInjector: this.injector, elementInjector });
      if (config.context && typeof config.context === 'object') Object.assign(componentRef.instance as object, config.context);
      ref.componentRef = componentRef as ComponentRef<T>;
    }
    pane.appendChild(componentRef.location.nativeElement);
    this.container().appendChild(overlay);
    this.appRef.attachView(componentRef.hostView);
    componentRef.changeDetectorRef.detectChanges();

    wrapper.addEventListener('click', (event) => {
      if (event.target === wrapper && config.closeOnBackdropClick && UiDialogService.top()?.ref === ref) ref.close();
    });
    UiDialogService.open.push({ ref, config });
    this.listenToEsc();
    if (config.autoFocus) {
      // the button that opened the dialog loses the focus (Enter does not open it again)
      (this.document.activeElement as HTMLElement)?.blur?.();
      pane.focus({ preventScroll: true });
    }
    return ref;
  }

  private static top() {
    return UiDialogService.open[UiDialogService.open.length - 1];
  }

  private container(): HTMLElement {
    let container = this.document.querySelector<HTMLElement>('body > .ui-overlay-container');
    if (!container) {
      container = this.document.createElement('div');
      container.className = 'ui-overlay-container';
      this.document.body.appendChild(container);
    }
    return container;
  }

  private listenToEsc(): void {
    if (UiDialogService.escListening) return;
    UiDialogService.escListening = true;
    this.document.addEventListener('keydown', (event: KeyboardEvent) => {
      const top = UiDialogService.top();
      if (event.key === 'Escape' && top?.config.closeOnEsc) top.ref.close();
    });
  }
}
