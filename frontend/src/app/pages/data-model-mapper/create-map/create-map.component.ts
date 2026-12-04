import { Component, EventEmitter, Input, OnInit, Output, ChangeDetectionStrategy } from '@angular/core';
import { UiDialogRef, UiDialogService, UiToastConfig, UiToastService } from '../../../ui';
import { TranslateService } from '@ngx-translate/core';
import { ConfigService } from '../../../services/config.service';
import { Mapper } from '../../../model/mapperRecord/mapper';
import { AppConfig } from '../../../model/appConfig';
import { ErrorDialogMapperRecordService } from '../../error-dialog/error-dialog-mapperRecord.service';
import { DMMService } from '../dmm.service';
import { Router } from '@angular/router';
import { AuthService } from '../../../auth/services/auth.service';

@Component({
  standalone: false,
  selector: 'create-map-and-mapperRecord',
  templateUrl: './create-map.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./create-map.component.scss'],
})
export class CreateMapComponent implements OnInit {
  //TODO check if properties cleaning is required
  @Input() value: any;
  @Output() editedValue = new EventEmitter<unknown>();
  mapperRecordId: string;
  message: string;
  name = '';
  sourceDataType: string;
  selectedFile: File;
  json: Record<string, unknown>;
  loaded = false;
  mappers: Mapper[];
  createMapperRecord = false;
  mapId: string;
  unsaved: { schema: any; source: any };
  status: string;
  description: string;
  save: boolean;
  sources: any[];
  dataModels: any[];
  /** the mapper records (_id, name, sourceDataID, dataModelID): who else uses the source / schema of this record */
  maps: any[] = [];
  /** save the source / schema as a new version only for this record (the others keep the current one) */
  separateSource = false;
  separateSchema = false;
  saveSchema = false;
  path: string;
  saveSource = false;
  placeholders = {
    mapperRecordId: this.translate.instant('general.mapperRecords.mapperRecordId'),
    mapId: this.translate.instant('general.dmm.mapId'),
  };
  jsonMap: object;
  schema: object;
  config: object;
  sourceDataURL: string;
  dataModelURL: string;
  sourceData: string | object;
  dataModelID: string;
  sourceDataID: string;
  sourceSaved: any;
  schemaSaved: any;
  minioObjName: string;
  bucket: string;
  etag: any;

  constructor(
    protected dialogService: UiDialogService,
    private dmmService: DMMService,
    protected ref: UiDialogRef<CreateMapComponent>,
    private toastrService: UiToastService,
    private errorService: ErrorDialogMapperRecordService,
    private translate: TranslateService,
    private router: Router,
    private authService: AuthService
  ) {}

  /** shared with the other users (login enabled): the source / schema saved, read only for them */
  shareSource = false;
  shareSchema = false;
  private sharedBefore = { source: false, schema: false };

  /** the login enabled (a user logged in: a guest does not get here): the source / schema can be shared */
  get canShare(): boolean {
    return this.authService.enabled;
  }

  cancel(): void {
    this.ref.close();
  }


  ngOnInit(): void {
    this.loaded = false;
    if (this.value)
      //TODO check if it is required using value
      for (const key in this.value) this[key] = this.value[key];
    console.debug(this);
    console.debug(this.saveSchema);
    console.debug(this.saveSource);
    // (the confirmation dialog "There are unsaved changes" is this component with only a message: no unsaved, it
    // threw TypeError and the record was not saved)
    if (!this.unsaved?.schema) this.saveSchema = false;
    if (!this.unsaved?.source) this.saveSource = false;
    // shared already: the checkboxes ticked
    if (!this.message) {
      this.shareSource = this.sharedBefore.source = !!this.ownRecord('sources')?.sharedWithUsers;
      this.shareSchema = this.sharedBefore.schema = !!this.ownRecord('dataModels')?.sharedWithUsers;
    }
    // the label of the checkboxes: update when the record has its source / schema in the DB already
    if (!this.message && !this.save) {
      this.sourceSaved = this.sourceSaved || !!this.ownRecord('sources');
      this.schemaSaved = this.schemaSaved || !!this.ownRecord('dataModels');
    }
    console.debug(this.saveSchema);
    console.debug(this.saveSource);
  }

  confirm() {
    try {
      this.onSubmit();
    } catch (error) {
      console.error(error);
    }
  }

  confirmSubmit() {
    this.ref.close(true);
  }

  async onSubmit() {
    if ((this.unsaved.schema && !this.saveSchema) || (this.unsaved.source && !this.saveSource))
      this.dialogService
        .open(CreateMapComponent, {
          context: {
            message: 'There are unsaved changes. Are you sure you want to discard them ?',
          },
        })
        .onClose.subscribe(async (confirm) => {
          if (confirm) {
            await this.submit();
          }
        });
    else await this.submit();
  }

  selectFiltered(property: string, key: string, value: string) {
    try {
      return this[property].filter(
        (filteredProperty: { [x: string]: string | object | number; mapRef: string }) => filteredProperty[key] == value && filteredProperty.mapRef
      )[0];
    } catch (error) {
      console.error(error);
      return false;
    }
  }

  sourceNameAlreadyExists() {
    return this.saveSource && (this.ownRecord('sources') || this.selectFiltered('sources', 'name', this.name));
  }
  schemaNameAlreadyExists() {
    return this.saveSchema && (this.ownRecord('dataModels') || this.selectFiltered('dataModels', 'name', this.name));
  }

  /** The source / schema of this record (mapRef): the one PUT /source, /dataModel with this mapRef changes. */
  ownRecord(property: 'sources' | 'dataModels') {
    return this.mapperRecordId && (this[property] || []).find((record) => record?.mapRef && record.mapRef == this.mapperRecordId);
  }

  /** The other mapper records using the source / schema of this record: saving it changes it for them too. */
  sharedWith(property: 'sources' | 'dataModels'): string[] {
    const own = this.ownRecord(property);
    if (this.save || !own) return [];
    const field = property === 'sources' ? 'sourceDataID' : 'dataModelID';
    return (this.maps || []).filter((map) => map?._id != this.mapperRecordId && map?.[field] == own._id).map((map) => map.name);
  }

  // "name v2", "name v3"...: a name no other source / schema has (the one of a standalone record is unique)
  private versionName(property: 'sources' | 'dataModels', name: string): string {
    const names = new Set((this[property] || []).map((record) => record?.name));
    let version = 2;
    while (names.has(`${name} v${version}`)) version++;
    return `${name} v${version}`;
  }

  // a new standalone source / schema with this content, used by this record only (what it used goes on for the others)
  private async saveVersion(property: 'sources' | 'dataModels', content): Promise<string> {
    const name = this.versionName(property, this.name);
    if (property === 'sources') {
      const created: any = await this.dmmService.saveSource(name, undefined, undefined, undefined, content, this.minioObjName, this.bucket, this.etag, this.path);
      await this.dmmService.useSource(this.mapperRecordId, created._id);
      return created._id;
    }
    const created: any = await this.dmmService.saveSchema(name, undefined, undefined, undefined, content);
    await this.dmmService.useSchema(this.mapperRecordId, created._id);
    return created._id;
  }

  async submit() {
    let errors: boolean;
    const name = this.name,
      mapperRecordId = this.mapperRecordId,
      description = this.description,
      status = this.status;

    if (this.sourceNameAlreadyExists())
      //TODO this way a different source with the same name will be overwritten. Change this or sourceNameAlreadyExists fn
      this.sourceSaved = true; //TODO this way a different source with the same name will be overwritten . Change this or sourceNameAlreadyExists fn

    if (!errors && this.schemaNameAlreadyExists())
      //TODO this way a different schema with the same name will be overwritten. Change this or schemaAlreadyExists fn
      this.schemaSaved = true; //TODO this way a different schema with the same name will be overwritten. Change this or schemaAlreadyExists fn

    if (!errors)
      try {
        const params = [
          mapperRecordId,
          name,
          status,
          description,
          this.jsonMap,
          this.saveSchema || (!this.dataModelURL && !this.dataModelID) ? this.schema : undefined,
          this.sourceDataType,
          this.config,
          this.saveSource ? undefined : this.sourceDataURL,
          this.saveSchema ? undefined : this.dataModelURL,
          this.saveSchema ? undefined : this.dataModelID,
          this.saveSource ? this.sourceData : undefined,
          this.saveSource ? undefined : this.sourceDataID,
          this.saveSource ? undefined : this.minioObjName,
          this.saveSource ? undefined : this.bucket,
          this.saveSource ? undefined : this.etag,
          this.path,
        ] as const;

        if (this.save) {
          let mapperRecord = await this.dmmService.saveMap(...params);
          mapperRecord.mapperRecordId = this.mapperRecordId = mapperRecord._id;
          console.debug(this.mapperRecordId)
          if (!errors && this.saveSchema)
            try {
              console.debug(this.schemaSaved)
              if (!this.schemaSaved) await this.dmmService.saveSchema(name, this.mapperRecordId, status, description, this.schema);
              else await this.dmmService.updateSchema(name, this.mapperRecordId, status, description, this.schema);
            } catch (error) {
              this.errorHandle('schema', error);
              errors = true;
            }
          if (!errors && this.saveSource)
            try {
              if (!this.sourceSaved)
                await this.dmmService.saveSource(
                  name,
                  this.mapperRecordId,
                  status,
                  description,
                  this.sourceData,
                  this.minioObjName,
                  this.bucket,
                  this.etag,
                  this.path
                );
              else
                await this.dmmService.updateSource(
                  name,
                  this.mapperRecordId,
                  status,
                  description,
                  this.sourceData,
                  this.minioObjName,
                  this.bucket,
                  this.etag,
                  this.path
                );
            } catch (error) {
              this.errorHandle('source', error);
              errors = true;
            }
          if (this.saveSchema || this.saveSource) {
            mapperRecord = await this.dmmService.getMap(mapperRecord._id);
            mapperRecord.mapperRecordId = this.mapperRecordId;
          }
          if (!errors) errors = await this.applySharing(mapperRecord);
          if (!errors) {
            console.debug(mapperRecord);
            this.ref.close({ ...mapperRecord, saveSchema: this.saveSchema, saveSource: this.saveSource });
            this.editedValue.emit({ ...mapperRecord });
            this.showToast('primary', this.translate.instant('general.dmm.map_added_message'), '');
          }
        } else {
          // First the source / schema, then the record with their ids: the record always says what it uses, and when
          // it uses another one (or none) the one it used is released (to another record that uses it, or standalone).
          // (Before, the record was saved first without sourceDataID and the source after: the backend had to keep the
          // ownership of a record left without source, an exception.)
          const versionSchema = this.saveSchema && this.separateSchema && this.sharedWith('dataModels').length > 0;
          const versionSource = this.saveSource && this.separateSource && this.sharedWith('sources').length > 0;
          let schemaId: string, sourceId: string;
          if (this.saveSchema)
            try {
              schemaId = versionSchema
                ? await this.saveVersion('dataModels', this.schema)
                : // the schema of this record (PUT with its mapRef): modified, or created when it has none of its own
                  (await this.dmmService.updateSchema(name, this.mapperRecordId, status, description, this.schema))?._id;
            } catch (error) {
              this.errorHandle('schema', error);
              errors = true;
            }
          if (!errors && this.saveSource)
            try {
              sourceId = versionSource
                ? await this.saveVersion('sources', this.sourceData)
                : // see the schema
                  (await this.dmmService.updateSource(name, this.mapperRecordId, status, description, this.sourceData, this.minioObjName, this.bucket, this.etag, this.path) as any)?._id;
            } catch (error) {
              this.errorHandle('source', error);
              errors = true;
            }
          if (errors) return;
          // the record: with the ids of what was saved, without their content inline (it would win over the ids)
          const recordParams: any[] = [...params];
          if (this.saveSchema) {
            recordParams[5] = undefined;
            recordParams[10] = schemaId;
          }
          if (this.saveSource) {
            recordParams[11] = undefined;
            recordParams[12] = sourceId;
          }
          let mapperRecord = await this.dmmService.updateMap(...(recordParams as unknown as typeof params));
          mapperRecord.mapperRecordId = this.mapperRecordId = mapperRecord._id;
          mapperRecord.description = this.description;
          mapperRecord.status = this.status;
          if (this.saveSchema || this.saveSource) {
            mapperRecord = await this.dmmService.getMap(mapperRecord._id);
            mapperRecord.mapperRecordId = this.mapperRecordId;
          }
          if (!errors) errors = await this.applySharing(mapperRecord);
          if (!errors) {
            this.ref.close({ ...mapperRecord, saveSchema: this.saveSchema, saveSource: this.saveSource });
            this.editedValue.emit({ ...mapperRecord });
            this.showToast('primary', this.translate.instant('general.dmm.map_edited_message'), '');
          }
        }
      } catch (error) {
        this.errorHandle('record', error);
        errors = true;
      }
  }

  /** The source / schema saved shared with the other users, or not any more (as the checkboxes say). */
  private async applySharing(mapperRecord): Promise<boolean> {
    if (!this.canShare) return false;
    try {
      if (this.saveSource && mapperRecord?.sourceDataID && (this.shareSource || this.sharedBefore.source))
        await this.dmmService.shareSource(mapperRecord.sourceDataID, this.shareSource);
      if (this.saveSchema && mapperRecord?.dataModelID && (this.shareSchema || this.sharedBefore.schema))
        await this.dmmService.shareSchema(mapperRecord.dataModelID, this.shareSchema);
      return false;
    } catch (error) {
      this.errorHandle('sharing', error);
      return true;
    }
  }

  errorHandle(entity: string, error) {
    console.error(error);
    const errors: Object[] = [];

    if (!this.jsonMap)
      errors.push({
        path: 'root.map',
        message: 'Value required',
        errorcount: JSON.parse(JSON.stringify(errors.length)) + 1,
      });
    if (!this.schema && !this.dataModelID && !this.dataModelURL)
      errors.push({
        path: 'root.schema',
        message: 'Value required',
        errorcount: JSON.parse(JSON.stringify(errors.length)) + 1,
      });
    if (!this.mapperRecordId) console.error('could not retrieve mapperRecordId');
    if (!this.name)
      errors.push({
        path: 'root.name',
        property: 'minLength',
        message: 'Value required',
        errorcount: JSON.parse(JSON.stringify(errors.length)) + 1,
      });
    if (!this.status)
      errors.push({
        path: 'root.status',
        property: 'minLength',
        message: 'Value required',
        errorcount: JSON.parse(JSON.stringify(errors.length)) + 1,
      });
    if (!this.description)
      errors.push({
        path: 'root.description',
        property: 'minLength',
        message: 'Value required',
        errorcount: JSON.parse(JSON.stringify(errors.length)) + 1,
      });
    if (!this.sourceData && !this.sourceDataURL && !this.sourceDataID && !this.bucket && !this.minioObjName)
      errors.push({
        path: 'root.source',
        property: 'minLength',
        message: 'Value required',
        errorcount: JSON.parse(JSON.stringify(errors.length)) + 1,
      });
    if (error.status == 403 || error.status == 401) this.router.navigateByUrl('/login/loginPopup');
    else if (error.status == 0) this.errorService.openErrorDialog(error);
    else if (error?.status == 400 || error?.message == 'Schema required' || error?.message == 'Map required')
      if (error?.error == 'id already exists' || error?.error?.error == 'id already exists')
        this.errorService.openErrorDialog({
          error: 'EDITOR_VALIDATION_ERROR',
          validationErrors: [
            ...errors,
            {
              path: 'root._id',
              property: 'minLength',
              message: 'A ' + entity + ' with map ID < ' + this.mapperRecordId + ' > already exists',
              errorcount: JSON.parse(JSON.stringify(errors.length)) + 1,
            },
          ],
        });
      else
        this.errorService.openErrorDialog({
          error: 'EDITOR_VALIDATION_ERROR',
          validationErrors: errors,
        });
    else this.errorService.openErrorDialog(error);
  }

  private showToast(type: string, title: string, body: string) {
    const config = {
      status: type,
      destroyByClick: true,
      duration: 2500,
      hasIcon: true,
      position: 'bottom-right',
      preventDuplicates: true,
    } as Partial<UiToastConfig>;

    this.toastrService.show(body, title, config);
  }
}
