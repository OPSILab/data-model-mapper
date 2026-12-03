import {
  ApplicationRef, ComponentRef, Directive, ElementRef, EnvironmentInjector, HostBinding, HostListener, Inject, Input,
  OnDestroy, createComponent,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { UiMenuComponent, UiMenuItem } from './menu';

const OFFSET = 15;

/** [uiContextMenu]="items" uiContextMenuTag="...": a menu under the element, opened by a click on it. */
@Directive({ selector: '[uiContextMenu]' })
export class UiContextMenuDirective implements OnDestroy {
  @Input() uiContextMenu: UiMenuItem[] = [];
  @Input() uiContextMenuTag: string;
  @HostBinding('class.context-menu-host') host = true;

  private menu?: { element: HTMLElement; ref: ComponentRef<UiMenuComponent>; remove: () => void };

  constructor(
    private element: ElementRef<HTMLElement>,
    private appRef: ApplicationRef,
    private injector: EnvironmentInjector,
    @Inject(DOCUMENT) private document: Document,
  ) {}

  @HostListener('click')
  toggle(): void {
    if (this.menu) this.hide();
    else this.show();
  }

  ngOnDestroy(): void {
    this.hide();
  }

  private show(): void {
    const container = this.document.createElement('ui-context-menu');
    container.className = 'bottom';
    const ref = createComponent(UiMenuComponent, { environmentInjector: this.injector });
    ref.setInput('items', this.uiContextMenu || []);
    ref.setInput('tag', this.uiContextMenuTag);
    ref.location.nativeElement.classList.add('context-menu');
    this.appRef.attachView(ref.hostView);
    container.appendChild(ref.location.nativeElement);
    container.style.position = 'fixed';
    container.style.zIndex = '1050';
    container.style.visibility = 'hidden';
    this.document.body.appendChild(container);
    ref.changeDetectorRef.detectChanges();
    const rect = this.element.nativeElement.getBoundingClientRect();
    const left = rect.left + rect.width / 2 - container.offsetWidth / 2;
    container.style.left = `${Math.max(0, Math.min(left, this.document.documentElement.clientWidth - container.offsetWidth))}px`;
    container.style.top = `${rect.bottom + OFFSET}px`;
    container.style.visibility = '';
    const closeOnItem = ref.instance.itemClick.subscribe(() => this.hide());
    const onPointer = (event: Event) => {
      const target = event.target as Node;
      if (!container.contains(target) && !this.element.nativeElement.contains(target)) this.hide();
    };
    this.document.addEventListener('mousedown', onPointer, true);
    this.menu = {
      element: container,
      ref,
      remove: () => {
        closeOnItem.unsubscribe();
        this.document.removeEventListener('mousedown', onPointer, true);
      },
    };
  }

  private hide(): void {
    if (!this.menu) return;
    this.menu.remove();
    this.appRef.detachView(this.menu.ref.hostView);
    this.menu.ref.destroy();
    this.menu.element.remove();
    this.menu = undefined;
  }
}
