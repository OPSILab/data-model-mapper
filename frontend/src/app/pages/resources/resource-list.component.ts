import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, TemplateRef, ViewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { LocalDataSource } from 'angular2-smart-table';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ThemeService, UiDialogRef, UiDialogService, UiToastService } from '../../ui';
import { AuthService } from '../../auth/services/auth.service';
import { DMMService } from '../data-model-mapper/dmm.service';
import { ErrorDialogService } from '../error-dialog/error-dialog.service';
import { ViewMode, ViewModeService } from '../../services/view-mode.service';
import { CardList } from '../shared/card-list';
import { Resource, ResourceKind, ResourceUser, formatSize, toResource } from './resource';
import { ResourceActionsCellComponent, ResourceUsersCellComponent } from './resource-cells.component';
import { ResourceDetailComponent } from './resource-detail.component';

/* The sources (/pages/sources) or the schemas (/pages/schemas) saved in the database, with the mapper records using
 * them: as a table or as cards (the view chosen in the header). Details and edit in a dialog; delete when no mapper
 * record uses it (as the backend: 400 otherwise). */
@Component({
  standalone: false,
  selector: 'resource-list',
  templateUrl: './resource-list.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class ResourceListComponent implements OnInit, OnDestroy {
  @ViewChild('confirmDelete', { static: true }) confirmDeleteRef: TemplateRef<unknown>;

  kind: ResourceKind = 'source';
  resources: Resource[] = [];
  maps: any[] = [];
  loading = false;
  viewMode: ViewMode = 'table';
  /** the page in a card (the mold themes, as Mapper records) */
  framed = false;
  /** a guest (login enabled, guests allowed, nobody logged in): read only */
  guest = false;
  pageSize = 10;
  settings: Record<string, unknown>;
  table = new LocalDataSource();
  cards = new CardList<Resource>(
    (resource) => `${resource.name} ${resource.format} ${resource.users.map((user) => user.name).join(' ')}`,
    (resource) => resource.name
  );
  readonly formatSize = formatSize;
  private unsubscribe = new Subject<void>();

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private dmmService: DMMService,
    private translate: TranslateService,
    private dialogService: UiDialogService,
    private toastService: UiToastService,
    private errorService: ErrorDialogService,
    private viewModeService: ViewModeService,
    private themeService: ThemeService,
    private authService: AuthService
  ) {}

  ngOnInit(): void {
    this.authService.guest$.pipe(takeUntil(this.unsubscribe)).subscribe((guest) => {
      this.guest = guest;
      this.settings = this.tableSettings();
    });
    this.framed = this.isFramed(this.themeService.currentTheme);
    this.themeService
      .onThemeChange()
      .pipe(takeUntil(this.unsubscribe))
      .subscribe((theme) => (this.framed = this.isFramed(theme?.name)));
    this.viewModeService
      .onChange()
      .pipe(takeUntil(this.unsubscribe))
      .subscribe((mode) => (this.viewMode = mode));
    // the same component for both routes: the kind from the route data
    this.route.data.pipe(takeUntil(this.unsubscribe)).subscribe((data) => {
      this.kind = data?.kind === 'schema' ? 'schema' : 'source';
      this.settings = this.tableSettings();
      this.cards.reset();
      void this.load();
    });
    this.translate.onLangChange.pipe(takeUntil(this.unsubscribe)).subscribe(() => (this.settings = this.tableSettings()));
  }

  ngOnDestroy(): void {
    this.unsubscribe.next();
    this.unsubscribe.complete();
  }

  private isFramed(theme: string): boolean {
    return theme === 'mold' || theme === 'mold2';
  }

  get title(): string {
    return this.kind === 'schema' ? 'general.resources.schemas' : 'general.resources.sources';
  }

  async load(): Promise<void> {
    this.loading = true;
    try {
      const [records, maps] = await Promise.all([
        this.kind === 'schema' ? this.dmmService.getSchemas() : this.dmmService.getDBSources(),
        this.dmmService.getMaps(),
      ]);
      this.maps = (maps || []).map((map) => ({ _id: map._id, name: map.name }));
      this.resources = (records || []).map((record) => toResource(this.kind, record, maps || []));
      void this.table.load(this.resources);
      this.table.setPaging(1, this.pageSize, true);
      this.cards.load(this.resources);
    } catch (error) {
      if (error?.status == 0) error.message = 'Unable to reach server';
      this.errorService.openErrorDialog(error);
    }
    this.loading = false;
  }

  onPageSizeChange(size: number): void {
    this.pageSize = Number(size);
    this.table.setPaging(1, this.pageSize, true);
  }

  resetFilters(): void {
    this.table.reset();
    this.cards.reset();
  }

  openMapper(user: ResourceUser): void {
    void this.router.navigate(['/pages/dmm-editor', { inputID: user.id }]);
  }

  view(resource: Resource): void {
    this.openDetail({
      resource,
      maps: this.maps,
      guest: this.guest,
      shared: this.isReadOnly(resource),
      canShare: !this.guest && this.authService.canShare(resource?.record),
    });
  }

  // a new standalone source / schema (not of a mapper record: kept when the mapper records using it are deleted)
  createNew(): void {
    this.openDetail({ create: true, kind: this.kind, maps: this.maps });
  }

  private openDetail(context: Record<string, unknown>): void {
    this.dialogService
      .open(ResourceDetailComponent, { context, closeOnBackdropClick: false })
      .onClose.subscribe((result) => {
        if (result?.openMapper) this.openMapper(result.openMapper);
        else if (result?.deleted || result?.saved) void this.load();
      });
  }

  remove(resource: Resource): void {
    if (resource.users.length) {
      this.toastService.show(
        this.translate.instant('general.resources.delete_blocked_message', { names: resource.users.map((user) => user.name).join(', ') }),
        this.translate.instant('general.resources.delete_blocked'),
        { status: 'warning' }
      );
      return;
    }
    const ref: UiDialogRef = this.dialogService.open(this.confirmDeleteRef, {
      context: {
        resource,
        callback: async () => {
          try {
            if (resource.kind === 'schema') await this.dmmService.deleteSchema(resource.id);
            else await this.dmmService.deleteSource(resource.id);
            ref.close();
            this.toastService.show(resource.name, this.translate.instant('general.resources.deleted'), { status: 'success' });
            void this.load();
          } catch (error) {
            ref.close();
            this.errorService.openErrorDialog(error);
          }
        },
      },
    });
  }

  /** a shared record (of nobody, or shared by its user) with the login enabled: the badge */
  isShared(resource: Resource): boolean {
    return this.authService.isShared(resource?.record);
  }

  /** not of the user logged in: read only (delete, save: no; a new version of one's own: yes) */
  isReadOnly(resource: Resource): boolean {
    return this.authService.isReadOnly(resource?.record);
  }

  trackById(index: number, resource: Resource): string {
    return resource?.id || String(index);
  }

  formatLabel(resource: Resource): string {
    return { json: 'JSON', csv: 'CSV', excel: 'Excel', schema: 'JSON Schema' }[resource.format];
  }

  private tableSettings(): Record<string, unknown> {
    const t = (key: string) => this.translate.instant(key) as string;
    return {
      mode: 'external',
      attr: { class: 'table table-bordered' },
      pager: { perPage: this.pageSize },
      actions: { add: false, edit: false, delete: false },
      columns: {
        name: {
          title: t('general.resources.name'),
          type: 'html',
          width: '25%',
          sortDirection: 'asc',
          valuePrepareFunction: (value, cell) =>
            escapeHtml(value) +
            (cell.getRow().getData().record?.mapRef ? '' : ` <span class="dmm-badge">${escapeHtml(t('general.resources.standalone'))}</span>`) +
            (this.isShared(cell.getRow().getData()) ? ` <span class="dmm-badge">${escapeHtml(t('general.shared'))}</span>` : ''),
        },
        format: {
          title: t('general.resources.format'),
          width: '12%',
          valuePrepareFunction: (value, cell) => this.formatLabel(cell.getRow().getData()),
          filterFunction: (value, search) => this.formatLabel({ format: value } as Resource).toLowerCase().includes((search || '').toLowerCase()),
        },
        size: {
          title: t('general.resources.size'),
          width: '10%',
          isFilterable: false,
          valuePrepareFunction: (value) => formatSize(value),
        },
        users: {
          title: t('general.resources.used_by'),
          width: '38%',
          type: 'custom',
          renderComponent: ResourceUsersCellComponent,
          // filter on the names of the mapper records
          filterFunction: (users: ResourceUser[], search) =>
            (users || []).some((user) => (user.name || '').toLowerCase().includes((search || '').toLowerCase())),
          compareFunction: (direction, a: ResourceUser[], b: ResourceUser[]) => direction * ((a?.length || 0) - (b?.length || 0)),
          componentInitFunction: (instance: ResourceUsersCellComponent, cell) => {
            instance.users = cell.getRow().getData().users;
            instance.open = (user) => this.openMapper(user);
          },
        },
        actions: {
          title: t('general.dmm.actions'),
          width: '15%',
          isSortable: false,
          isFilterable: false,
          type: 'custom',
          renderComponent: ResourceActionsCellComponent,
          componentInitFunction: (instance: ResourceActionsCellComponent, cell) => {
            instance.resource = cell.getRow().getData();
            instance.view = (resource) => this.view(resource);
            instance.remove = (resource) => this.remove(resource);
            instance.readOnly = this.guest || this.isReadOnly(cell.getRow().getData());
          },
        },
      },
    };
  }
}

function escapeHtml(text: unknown): string {
  return String(text ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}
