import { AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, OnDestroy, ViewChild } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import JSONEditor from 'jsoneditor';
import { UiDialogRef, UiDialogService, UiToastService } from '../../ui';
import { DialogSchemaBuilderComponent } from '../data-model-mapper/dialog-schema-builder/dialog-schema-builder.component';
import { DMMService, ExcelPreview } from '../data-model-mapper/dmm.service';
import { ErrorDialogService } from '../error-dialog/error-dialog.service';
import { Resource, ResourceFormat, ResourceKind, ResourceUser, formatSize } from './resource';
import { readAsBase64 } from '../shared/excel-file';

/* A source or a schema: its content (JSON / JSON Schema in an editor, CSV as text, Excel as the first rows of a sheet,
 * replaceable with another file), who created it and the mapper records using it.
 *  - Save: the content in place (PUT /source, /dataModel by _id): it changes for every mapper record using it (a
 *    warning says which, when more than one).
 *  - Save as new version: a new standalone source / schema with the content of the editor, used by the mapper record
 *    chosen (PUT /map/source, /map/dataModel) or by none.
 *  - Create (create: true): a new standalone source / schema, of the format chosen, optionally used by a mapper record.
 *  - Delete: when no mapper record uses it.
 * Closes with { saved }, { deleted } or { openMapper }. */
@Component({
  standalone: false,
  selector: 'resource-detail',
  templateUrl: './resource-detail.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: [`
    :host { display: block; }
    ui-card { width: min(70rem, 95vw); max-height: 92vh; margin: 0; }
    ui-card-body { overflow: auto; }
    .resource-editor { height: 24rem; }
    .resource-csv { width: 100%; height: 24rem; font-family: monospace; font-size: 0.85rem; white-space: pre; }
    .resource-meta { display: flex; flex-wrap: wrap; gap: 1.5rem; margin-bottom: 1rem; }
    .resource-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 1rem; margin-bottom: 1rem; }
    .resource-form input { min-width: 18rem; }
    .resource-warning { border-left: 4px solid var(--color-warning-500); background: var(--background-basic-color-2); padding: 0.5rem 0.75rem; margin-bottom: 1rem; }
    .resource-version { border: 1px solid var(--divider-color); border-radius: 0.25rem; padding: 0.75rem; margin-top: 1rem; }
    .excel-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-bottom: 0.5rem; }
    .excel-table { max-height: 20rem; overflow: auto; }
    .excel-table table { font-size: 0.85rem; margin: 0; }
    .excel-table th { position: sticky; top: 0; }
    .dmm-card-label { font-size: 0.75rem; font-weight: 600; text-transform: uppercase; color: var(--text-hint-color); margin-bottom: 0.25rem; }
  `],
})
export class ResourceDetailComponent implements AfterViewInit, OnDestroy {
  @ViewChild('jsonEditor') jsonEditorRef: ElementRef<HTMLElement>;
  @ViewChild('excelFile') excelFileRef: ElementRef<HTMLInputElement>;

  /** set by the dialog (context): the record to show, or create with the kind */
  resource: Resource;
  create = false;
  kind: ResourceKind = 'source';
  /** the mapper records, for the association (_id, name) */
  maps: any[] = [];
  /** a guest: read only (no save, no new version, no delete) */
  guest = false;
  /** a shared record with the login enabled: no save, no delete; a new version of one's own yes */
  shared = false;
  /** the user can share it with the other users (his own, the login enabled) */
  canShare = false;
  sharing = false;

  /** create: the name and the format of the new one */
  name = '';
  format: ResourceFormat = 'json';
  /** create / new version: the mapper record that will use it ('' none) */
  mapId = '';
  versionOpen = false;
  versionName = '';

  csvText = '';
  excel: ExcelPreview;
  excelSheet: string;
  /** a new Excel file, as base64 (the one to create, or to save in place of the current one) */
  excelReplacement: { name: string; base64: string };
  excelLoading = false;
  saving = false;
  confirmingDelete = false;
  dirty = false;
  readonly formatSize = formatSize;
  private editor: any;

  constructor(
    protected ref: UiDialogRef<ResourceDetailComponent>,
    private dmmService: DMMService,
    private translate: TranslateService,
    private toastService: UiToastService,
    private errorService: ErrorDialogService,
    private cdr: ChangeDetectorRef,
    private dialogService: UiDialogService
  ) {}

  get currentKind(): ResourceKind {
    return this.create ? this.kind : this.resource.kind;
  }

  get currentFormat(): ResourceFormat {
    if (this.currentKind === 'schema') return 'schema';
    return this.create ? this.format : this.resource.format;
  }

  get usesJsonEditor(): boolean {
    return this.currentFormat === 'json' || this.currentFormat === 'schema';
  }

  get sortedMaps(): any[] {
    return [...(this.maps || [])].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }

  get canSave(): boolean {
    if (this.saving) return false;
    if (this.create) return !!this.name.trim() && (this.currentFormat !== 'excel' || !!this.excelReplacement);
    if (this.resource.format === 'excel') return !!this.excelReplacement;
    return this.dirty;
  }

  async ngAfterViewInit(): Promise<void> {
    let content;
    if (!this.create) {
      const record = this.resource.record;
      this.versionName = this.nextVersionName(this.resource.name);
      if (this.usesJsonEditor) {
        content = this.resource.kind === 'schema' ? record.dataModel : record.source;
        // the schema as the editor of the mapper shows it: the keys the database cannot keep ($schema, $ref...) back
        if (this.resource.kind === 'schema' && content)
          try {
            content = await this.dmmService.cleanSchema(content);
          } catch (error) {
            console.error(error);
          }
      } else if (this.resource.format === 'csv') this.csvText = record.sourceCSV ?? record.source ?? '';
    } else
      content = this.kind === 'schema' ? { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', properties: {} } : [];
    // always there (hidden for CSV / Excel): the format of a new source can change
    this.editor = new JSONEditor(
      this.jsonEditorRef.nativeElement,
      { mode: 'code', modes: ['code', 'tree', 'view'], onChange: () => (this.dirty = true) },
      content ?? {}
    );
    if (!this.create && this.resource.format === 'excel') await this.loadExcel();
    this.cdr.detectChanges();
  }

  ngOnDestroy(): void {
    this.editor?.destroy?.();
  }

  close(result?: unknown): void {
    this.ref.close(result ?? (this.changed ? { saved: true } : undefined));
  }

  openMapper(user: ResourceUser): void {
    this.close({ openMapper: user });
  }

  async loadExcel(sheet?: string): Promise<void> {
    if (!this.excelReplacement && this.create) return;
    this.excelLoading = true;
    try {
      this.excel = await this.dmmService.excelPreview(
        this.excelReplacement ? { sourceData: this.excelReplacement.base64, sheet, rows: 20 } : { sourceDataID: this.resource.id, sheet, rows: 20 }
      );
      this.excelSheet = this.excel.sheet;
    } catch (error) {
      this.excel = undefined;
      this.errorService.openErrorDialog(error);
    }
    this.excelLoading = false;
    this.cdr.detectChanges();
  }

  pickExcelFile(): void {
    this.excelFileRef?.nativeElement.click();
  }

  async excelFileChosen(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      this.excelReplacement = { name: file.name, base64: await readAsBase64(file) };
      if (this.create && !this.name.trim()) this.name = file.name.replace(/\.xlsx?$/i, '');
      await this.loadExcel();
      if (!this.excel) this.excelReplacement = undefined;
    } catch (error) {
      this.errorService.openErrorDialog(error);
    }
    (event.target as HTMLInputElement).value = '';
  }

  /** The content of the editor / text / file; undefined (and a message) when it is not valid. */
  private content(): any {
    try {
      if (this.usesJsonEditor) return this.editor.get();
    } catch {
      this.toastService.show(this.translate.instant('general.resources.invalid_json'), this.translate.instant('general.error'), { status: 'danger' });
      return undefined;
    }
    if (this.currentFormat === 'csv') return this.csvText;
    return this.excelReplacement?.base64 ?? (this.create ? undefined : this.resource.record.sourceCSV ?? this.resource.record.source);
  }

  /** Save in place: the content changes for every mapper record using it. */
  async save(): Promise<void> {
    if (this.create) return this.saveNew(this.name.trim(), this.mapId);
    const content = this.content();
    if (content === undefined) return;
    this.saving = true;
    try {
      if (this.resource.kind === 'schema') await this.dmmService.updateSchemaById(this.resource.id, this.resource.record.name, content);
      else await this.dmmService.updateSourceById(this.resource.id, this.resource.record.name, content);
      this.toastService.show(this.resource.name, this.translate.instant('general.resources.saved'), { status: 'success' });
      this.close({ saved: true });
    } catch (error) {
      this.errorService.openErrorDialog(error);
    }
    this.saving = false;
  }

  /** A new standalone source / schema with the content of the editor; used by the mapper record mapId, or by none. */
  async saveNew(name: string, mapId: string): Promise<void> {
    const content = this.content();
    if (content === undefined || !name) return;
    this.saving = true;
    try {
      const created =
        this.currentKind === 'schema'
          ? await this.dmmService.saveSchema(name, undefined, undefined, undefined, content)
          : await this.dmmService.saveSource(name, undefined, undefined, undefined, content, undefined, undefined, undefined, undefined);
      if (mapId) {
        if (this.currentKind === 'schema') await this.dmmService.useSchema(mapId, created._id);
        else await this.dmmService.useSource(mapId, created._id);
      }
      const map = this.maps.find((item) => item._id === mapId);
      this.toastService.show(
        map ? this.translate.instant('general.resources.used_by_now', { name: map.name }) : name,
        this.translate.instant('general.resources.created'),
        { status: 'success' }
      );
      this.close({ saved: true });
    } catch (error) {
      this.errorService.openErrorDialog(error);
    }
    this.saving = false;
  }

  /** The guided editor of the Mapper editor, on the schema of the editor; what it gives back goes in the editor. */
  openSchemaBuilder(): void {
    let current;
    try {
      current = this.editor.get();
    } catch {
      current = undefined;
    }
    // an empty schema: the builder starts from its first field
    if (current && !Object.keys(current.properties || {}).length && !current.allOf) current = undefined;
    this.dialogService
      .open(DialogSchemaBuilderComponent, { context: { schema: current }, closeOnBackdropClick: false })
      .onClose.subscribe((schema) => {
        if (!schema) return;
        this.editor.set(schema);
        this.dirty = true;
        this.cdr.detectChanges();
      });
  }

  async remove(): Promise<void> {
    try {
      if (this.resource.kind === 'schema') await this.dmmService.deleteSchema(this.resource.id);
      else await this.dmmService.deleteSource(this.resource.id);
      this.toastService.show(this.resource.name, this.translate.instant('general.resources.deleted'), { status: 'success' });
      this.close({ deleted: true });
    } catch (error) {
      this.confirmingDelete = false;
      this.errorService.openErrorDialog(error);
    }
  }

  /** Shared with the other users (read only for them), or not any more (refused while their mapper records use it). */
  async toggleSharing(shared: boolean): Promise<void> {
    const record = this.resource.record;
    const previous = !!record.sharedWithUsers;
    record.sharedWithUsers = shared;
    this.sharing = true;
    try {
      const saved = this.resource.kind === 'schema' ? await this.dmmService.shareSchema(this.resource.id, shared) : await this.dmmService.shareSource(this.resource.id, shared);
      record.sharedWithUsers = !!saved?.sharedWithUsers;
      this.toastService.show(this.resource.name, this.translate.instant(shared ? 'general.resources.now_shared' : 'general.resources.now_private'), { status: 'success' });
      this.changed = true;
    } catch (error) {
      record.sharedWithUsers = previous;
      this.errorService.openErrorDialog(error);
    }
    this.sharing = false;
    this.cdr.detectChanges();
  }

  /** something changed without closing (the sharing): the list reloads when the dialog closes */
  changed = false;

  usersNames(): string {
    return (this.resource?.users || []).map((user) => user.name).join(', ');
  }

  cellText(value: unknown): string {
    return value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  }

  // "name v2", "name v3"... (the name of a standalone one must be new)
  private nextVersionName(name: string): string {
    const match = /^(.*) v(\d+)$/.exec(name || '');
    return match ? `${match[1]} v${Number(match[2]) + 1}` : `${name} v2`;
  }
}
