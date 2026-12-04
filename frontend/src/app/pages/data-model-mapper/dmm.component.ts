import { AppConfig } from './../../model/appConfig';
import { Component, OnInit, Inject, Optional, OnChanges, SimpleChanges, ChangeDetectionStrategy, ViewChild, ElementRef, AfterViewInit } from '@angular/core';
import { DMMService, ExcelPreview } from './dmm.service';
import { ThemeService, UiDialogService, UiToastConfig, UiToastService } from '../../ui';
import * as _ from 'lodash';
import JSONEditor from 'jsoneditor';
import { DOCUMENT } from '@angular/common';
import { TranslateService } from '@ngx-translate/core';
import { AuthService } from '../../auth/services/auth.service';
import { DialogImportComponent } from './dialog-import/dialog-import.component';
import { DialogDataMapComponent } from './dialog-dataMap/dialog-dataMap.component';
import { CreateMapComponent } from './create-map/create-map.component';
import { ExportFileComponent } from './export-file/export-file.component';
import { ErrorDialogMapperRecordService } from '../error-dialog/error-dialog-mapperRecord.service';
import { ActivatedRoute } from '@angular/router';
import { ConfigService } from '../../services/config.service';
import editor from './mapperEditor';
import { DialogSchemaBuilderComponent } from './dialog-schema-builder/dialog-schema-builder.component';
import { generateMock } from './schema-builder/mock-data';
import { isExcelBase64, readAsBase64 } from '../shared/excel-file';

let mapOptionsGl,
  mapGl = 'Set your mapping fields here'; //, mapperEditor

function o(obj) {
  return JSON.parse(JSON.stringify(obj));
}

@Component({
  standalone: false,
  selector: 'app-root',
  templateUrl: './dmm.component.html',//'./stepper_test.html',// './dmm.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./stepper_test.scss', './dmm.component.scss'], //,
  //changeDetection: ChangeDetectionStrategy.OnPush
})
export class DMMComponent implements OnInit, OnChanges, AfterViewInit {
  //TODO check if properties cleaning is required

  backendDown;
  inputID;
  isNotNew = false;
  map;
  mapOptions;
  outputEditorContainer: any;
  mapperEditorContainer: any;
  schemaEditorContainer;
  selectBox: any;
  separatorItem = ';';
  mapperRecord;
  mapObject;
  flipped = false;
  csvtable: any;
  paths: string[];
  mapperEditor: any;
  maps: any;
  mapper;
  schemas;
  selectedSchema;
  schemaJson;
  outputEditor: any;
  outputEditorOptions: any;
  schemaFromFile;
  selectedPath: any;
  selectMap;
  schemaOrMap = 'schema';
  name;
  dialog = false;
  mapperRecordId;
  partialCsv: any;
  rows: string[];
  schemaEditor: any;
  selectedDataModel;
  options2: {
    mode: string;
    modes: string[]; // allowed modes
    onModeChange: (newMode: any, oldMode: any) => void;
    onCreateMenu: (items: any, node: any) => any;
  };
  dataModelURL: any;

  snippet: any;
  ExportFileComponent = ExportFileComponent
  config: AppConfig;
  NGSI: boolean;
  savedSchema: any;
  oldMap: any;
  configEditorContainer: HTMLElement;
  configEditor: any;
  transformSettings: any;
  tempSchema: any;
  schemaRef: string;
  schemaRefFormat: string;
  schemaOptions: any;
  importedSchema: any;
  test
  ref?: any; // set when the page is opened as a dialog (the close button of the template)

  openDialog = editor.openDialog;
  exampleSchema = {
    info: 'set your schema here',
  };

  exampleSchema2 = {
    info: 'set your schema here',
    properties: {
      outputKey1: {
        type: 'string',
      },
      outputKey2: {
        type: 'string',
      },
    },
  };
  bodyEditorContainer: HTMLElement;
  bodyEditor: any;
  body: object;
  bodyEditorOptions: {
    mode: string;
    modes: string[]; // allowed modes
    onModeChange: (newMode: any, oldMode: any) => void;
  };
  curlEditorContainer: HTMLElement;
  curlEditor: any;
  curl: string;

  buckets: string[];
  minioObjectList: object[];
  minioObjName: string;
  bucket: string;
  etag: string;
  loading = false;
  loaded = true;
  dialogClosed: boolean;
  themeColors: any;

  constructor(
    @Inject(DOCUMENT) public document: Document,
    protected dialogService: UiDialogService,
    public windowService: UiDialogService,
    public errorService: ErrorDialogMapperRecordService,
    public dmmService: DMMService,
    public toastrService: UiToastService,
    public route: ActivatedRoute,
    public themeService: ThemeService,
    public configService: ConfigService, //public ref : any //public ref: UiDialogRef<any>,
    @Optional() private translateService?: TranslateService,
    @Optional() authService?: AuthService
  ) {
    this.config = configService.config as AppConfig;
    // a guest (login enabled, guests allowed, nobody logged in): tries the mapping, saves nothing
    authService?.guest$.subscribe((guest) => (this.guest = guest));
    this.authService = authService;
  }

  guest = false;
  private authService?: AuthService;
  /** the record loaded is shared (login enabled): no update, "save as new" makes a copy of one's own */
  sharedRecord = false;

  /*toBodyEditor() {
    throw new Error('Method not implemented.');
  }
  toOutputEditor() {
    throw new Error('Method not implemented.');
  }
  toMapEditor() {
    throw new Error('Method not implemented.');
  }
  toSchema() {
    throw new Error('Method not implemented.');
  }
  toConfig() {
    throw new Error('Method not implemented.');
  }*/

  @ViewChild('step1') step1Ref!: ElementRef;

  logStep1Content() {
    console.log('Step 1 content:', this.step1Ref.nativeElement.textContent);
  }

  next0() {
    this.logStep1Content()
    if (this.currentStep < this.steps.length - 1) this.currentStep++;
  }

  prev0() {
    if (this.currentStep > 0) this.currentStep--;
  }

  currentStep = 0;

  steps = [
    { label: "Source" },
    { label: "Configuration" },
    { label: "Schema" },
    { label: "Map file" },
    { label: "Output" },
    { label: "Body and curl" }
  ];

  transformSteps = [
    { label: "Source" },
    { label: "Output" },
    { label: "Body and curl" }
  ];

  changeStep(i) {
    if (this.dialog && this.transformSteps[i].label == "Body and curl" || !this.dialog && this.steps[i].label == "Body and curl") {
      this.updateBody()
      this.updateCurl()
    }
    this.currentStep = i
  }

  ngAfterViewInit() {
    this.logAllSteps();
  }

  next() {
    if (this.currentStep < this.steps.length - 1) this.currentStep++;
  }

  prev() {
    if (this.currentStep > 0) this.currentStep--;
  }

  logOtherSteps() {
    const step1 = document.getElementById('step-0');
    const step2 = document.getElementById('step-1');
    const step3 = document.getElementById('step-2');

    console.log('Step 1:', step1?.textContent?.trim());
    console.log('Step 2:', step2?.textContent?.trim());
    console.log('Step 3:', step3?.textContent?.trim());
  }

  private logAllSteps() {
    for (let i = 0; i < this.steps.length; i++) {
      const el = document.getElementById(`step-${i}`);
      console.log(`Step ${i}:`, el?.textContent?.trim());
    }
  }

  updateMap() {
    mapGl = this.map;
  }
  rawSchema() {
    return !(this.dataModelURL || (this.selectedSchema && this.selectedSchema != '---select schema---' && typeof this.selectedSchema == 'string'));
  }
  rawSource() {
    return !(this.source.sourceDataURL || this.source.selectedSource);
  }
  differences(object1, object2) {
    console.debug(object1);
    console.debug(object2);
    return JSON.stringify(object1) != JSON.stringify(object2);
  }
  ngOnChanges(changes: SimpleChanges): void {
    console.log(changes);
  }

  showUpdateButton() {
    this.isNotNew = true;
    document.getElementById('updateButton') && (document.getElementById('updateButton').hidden = false);
  }

  hideUpdateButton() {
    this.isNotNew = false;
    this.sharedRecord = false;
    document.getElementById('updateButton') && (document.getElementById('updateButton').hidden = true);
  }

  source = {
    sourceEditor: undefined,
    sourceEditorContainer: undefined,
    dbSources: undefined,
    minioSources: undefined,
    sourceOptions: undefined,
    sourceBeforeChanges: undefined,
    sourceFrom: undefined,
    sourceDataURL: undefined,
    selectedSource: undefined,
    sources: undefined,
    savedSource: undefined,
    csvSourceData: undefined,
    sourceRef: '',
    typeSource: undefined,
    sourceJson: undefined,
    emptySource: undefined,
    sourceRefFormat: undefined,
    selectedPath: undefined,
    paths: undefined,
    inputType: undefined,
    exampleSource: [
      {
        info: 'set your source json here',
      },
    ],

    source: () => {
      const filteredSource = this.source.sources.filter(
        (filteredSource) => filteredSource._id == this.source.selectedSource || filteredSource.etag == this.source.selectedSource
      )[0];
      if (this.source.sourceFrom == 'minio') {
        this.minioObjName = filteredSource.name;
        (this.bucket = filteredSource.bucket), (this.etag = filteredSource.etag);
      } else this.etag = this.bucket = this.minioObjName = undefined;
      return filteredSource.source || filteredSource.sourceCSV;
    },

    onUpdatePathForDataMap: ($event, root) => {
      if ($event == '.root$$$') $event = '';
      this.confirmMapping();
      console.debug({ $event, root })
      this.source.paths = this.selectMapJsonOptions(this.source.sourceEditor.getText(), '');
      console.debug(this.paths)
      mapOptionsGl = this.selectMapJsonOptions(this.source.sourceEditor.getText(), $event);
      console.debug(mapOptionsGl)
      //if (!$event && !root)
      //  mapOptionsGl[0] = "---no keys for selected path---"
      if (!mapOptionsGl[0]) mapOptionsGl[0] = '---no keys for selected path---';
      this.setMapEditor(true);
      this.showToast('basic', 'Path for data map updated', '', false);
    },

    sourceChanged: ($event) => {
      //if ($event && $event != "---select schema---") {
      try {
        if (this.source.selectedSource) {
          if (this.source.sourceDataURL) this.source.sourceDataURL = undefined;
          if (this.source.inputType == 'json') {
            this.source.sourceJson = this.source.source();
            this.source.sourceEditor.update(this.source.sourceJson);
            if (this.source.selectedPath != '' && !this.source.sourceJson[this.source.selectedPath]) this.source.selectedPath = '';
            mapOptionsGl = this.selectMapJsonOptions(this.source.sourceEditor.getText(), '');
            this.source.paths = this.selectMapJsonOptions(this.source.sourceEditor.getText(), '');
            this.source.onUpdatePathForDataMap('', true);
            console.debug($event);
            this.source.sourceBeforeChanges = JSON.parse(this.source.sourceEditor.getText());
            console.debug(this.source.sourceBeforeChanges);
          } else {
            this.source.csvSourceData = this.source.source();
            if (Array.isArray(this.source.csvSourceData)) this.source.csvSourceData = this.source.csvSourceData[0].data;
            this.source.sourceBeforeChanges = this.source.csvSourceData;
            console.debug(this.source.sourceBeforeChanges);
          }
        }
      } catch (error) {
        this.handleError(error, true, 'Error during importing source');
      }
      this.showToast('primary', 'Source loaded', '', false);
    },

    sourceFromChanged: ($event) => {
      if ($event == 'minio') this.source.minioSources = this.source.sources.filter((source) => source.from == 'minio');
      else this.source.dbSources = this.source.sources.filter((source) => source.from != 'minio');
    },

    loadSourceList: async () => {
      try {
        this.source.sources = this.config.data_model_mapper.minioCache ? await this.dmmService.getDBSources() : await this.dmmService.getSources();
      } catch (error) {
        this.handleError(error, false, false);
        this.source.sources = [];
        throw error;
      }
    },

    setSource: (source, limit) => {
      // Excel: the file itself (base64), never a part of it; undefined when it comes from a URL
      if (this.isExcel()) return this.excel.base64;
      console.debug({ sourceIsArray: Array.isArray(source), typeOfSource: (typeof source), limit, input: this.source.inputType, path: this.selectedPath })
      if ((Array.isArray(source) || typeof source == 'object') && limit && (this.source.inputType == 'json' || this.isSdmx())) {
        if (this.source.selectedPath && this.source.selectedPath != '.root$$$')
          source[this.source.selectedPath] = source[this.source.selectedPath].slice(0, 3);
        else if (Array.isArray(source))
          source = source.slice(0, 3);
      }
      else if (limit) {
        this.partialCsv = '';
        this.displayCSV(this.source.csvSourceData, this.csvtable, this.separatorItem);
        if (this.rows)
          this.partialCsv = this.partialCsv
            .concat(this.rows[0])
            .concat(this.rows[1] ? '\r\n' : '')
            .concat(this.rows[1] || '')
            .concat(this.rows[2] ? '\r\n' : '')
            .concat(this.rows[2] || '')
            .concat(this.rows[3] ? '\r\n' : '')
            .concat(this.rows[3] || '');
      }
      return this.source.inputType == 'csv' ? (limit ? this.partialCsv : this.source.csvSourceData) : source;
    },
  };

  async downloadGeoJson() {
    try {
      this.saveFile(JSON.stringify(await this.dmmService.downloadGeoJson(JSON.parse(this.outputEditor.getText()))), 'json');
    }
    catch (error) {
      this.handleError(error, false, false);
    }
  }

  async ngOnInit(): Promise<void> {
    editor.mapperEditor = undefined;

    this.source.sourceEditorContainer = this.document.getElementById('jsoneditor');
    this.configEditorContainer = this.document.getElementById('configEditor');
    this.mapperEditorContainer = this.document.getElementById('jsoneditor2');
    this.schemaEditorContainer = this.document.getElementById('schemaEditor');
    this.outputEditorContainer = this.document.getElementById('jsoneditor3');
    this.bodyEditorContainer = this.document.getElementById('bodyEditor');
    this.curlEditorContainer = this.document.getElementById('curlEditor');
    this.selectBox = <HTMLInputElement>this.document.getElementById('input-type');
    this.csvtable = this.document.getElementById('csv-table');

    try {
      await this.loadMapperList();
      await this.loadSchemaList();
      await this.source.loadSourceList();
    } catch (error) {
      this.handleError(error, false, false);
      if (error?.status == 0 || error?.error?.status == 0) {
        error.statusText = undefined;
        error.message = error.error.message = 'Unable to reach server';
        this.backendDown = true;
      }
      this.errorService.openErrorDialog(error);
    }

    this.source.sourceOptions = {
      mode: 'view',
      modes: ['view', 'code'], // allowed modes
      onModeChange: function (newMode, oldMode) { },
    };

    this.schemaOptions = {
      mode: 'view',
      modes: ['view', 'code'], // allowed modes
      onModeChange: function (newMode, oldMode) { },
    };

    this.source.sourceJson = [
      {
        info: 'set your source json here',
      },
    ];

    this.selectedDataModel = this.exampleSchema;

    const preview = {
      preview: 'set the source, set the json map and click preview to see the output json preview',
    };

    this.map = {
      'set a field from the output schema field list': 'set a field from the source input',
    };

    this.body = {};

    this.source.sourceEditor = new JSONEditor(this.source.sourceEditorContainer, this.source.sourceOptions, this.source.sourceJson);

    this.schemaEditor = new JSONEditor(this.schemaEditorContainer, this.schemaOptions, this.selectedDataModel);

    this.schemaEditor.update(this.exampleSchema);

    await this.resetConfigSettings();

    this.outputEditorOptions = {
      mode: 'view',
      modes: ['view', 'preview'], // allowed modes
      onModeChange: function (newMode, oldMode) { },
    };

    this.bodyEditorOptions = {
      mode: 'preview',
      modes: ['view', 'preview'], // allowed modes
      onModeChange: function (newMode, oldMode) { },
    };

    if (this.selectedSchema) this.schemaJson = this.selectFilteredSchema();

    this.setMapEditor(false);

    if (!this.outputEditor) this.outputEditor = new JSONEditor(this.outputEditorContainer, this.outputEditorOptions, preview);
    else this.outputEditor.update(preview);

    this.bodyEditor = new JSONEditor(this.bodyEditorContainer, this.bodyEditorOptions, this.body);

    //this.curlEditor = new JSONEditor(this.curlEditorContainer, this.bodyEditorOptions, "");

    if ((this.route.snapshot.params['inputID'] as string) || this.inputID) {
      if (this.route.snapshot.params['inputID'] as string) this.inputID = this.route.snapshot.params['inputID'] as string;
      this.selectMap = this.inputID;
      await this.mapChanged(this.inputID, false);
      if (this.source.inputType == 'csv' && !this.source.emptySource) this.updateCSVTable();
      this.updateBody();
      this.showUpdateButton();
    } else {
      this.importedSchema = this.exampleSchema;
      this.source.sourceBeforeChanges = o(this.source.sourceJson);
      console.debug(this.source.sourceBeforeChanges);
    }
  }

  setContext(unsaved, map, source, save) {
    //, schemaSaved, sourceSaved) {
    console.debug(this.source.selectedSource);
    console.debug(this.selectedSchema);
    return {
      unsaved,
      sources: this.source.sources,
      // the mapper records: who else uses the source / schema of this record (the warning of the save dialog)
      maps: this.maps,
      dataModels: this.schemas,
      save: save,
      path: this.selectedPath,
      sourceDataType: this.source.inputType,
      jsonMap: map,
      schema: unsaved.schema || this.rawSchema() ? JSON.parse(this.schemaEditor.getText()) : undefined,
      config: this.isSdmx() ? this.sdmxConfig() : this.transformSettings,
      sourceDataURL: this.source.sourceDataURL,
      sourceDataID: this.minioObjName ? undefined : this.source.selectedSource,
      dataModelURL: this.dataModelURL,
      dataModelID: this.selectedSchema && this.selectedSchema != '---select schema---' ? this.selectedSchema : undefined,
      sourceData: unsaved.source || this.rawSource() ? this.source.setSource(source, true) : undefined,
      schemaSaved: false,
      sourceSaved: false,
      minioObjName: this.minioObjName,
      etag: this.etag,
      bucket: this.bucket,
    };
  }

  unsaved() {
    return {
      schema: this.config.data_model_mapper.alwaysPromptSaveSource
        ? true
        : this.differences(this.importedSchema, JSON.parse(this.schemaEditor.getText())),
      source: this.config.data_model_mapper.alwaysPromptSaveSchema
        ? true
        : this.differences(
          this.source.sourceBeforeChanges,
          this.source.inputType == 'json' ? JSON.parse(this.source.sourceEditor.getText()) : this.source.csvSourceData
        ),
    };
  }

  saveRecord() {
    let source, map, unsaved;
    try {
      source = JSON.parse(this.source.sourceEditor.getText());
      map = JSON.parse(editor.mapperEditor.getText());
      unsaved = this.unsaved();

      this.dialogService
        .open(CreateMapComponent, {
          context: this.setContext(unsaved, map, source, true),
        })
        .onClose.subscribe(async (mapperRecord) => {
          if (mapperRecord) {
            this.mapperRecord = mapperRecord;
            // a new record of one's own (also the copy of a shared one): it can be updated
            this.sharedRecord = false;
            this.showUpdateButton();
            this.maps.push(mapperRecord);
            this.selectMap = mapperRecord.mapperRecordId; //TODO this does not work with ngModel and it should. Fix
            this.savedSchema = mapperRecord.saveSchema;
            this.source.savedSource = mapperRecord.saveSource;
            if (mapperRecord.saveSchema) {
              // the schema the record uses now (its own, or a new version only for it)
              const schemaSaved = await this.dmmService.getSchema(mapperRecord.dataModelID || null, null, mapperRecord.dataModelID ? null : mapperRecord._id);
              this.schemas.push(o(schemaSaved));
              this.importedSchema = JSON.parse(this.schemaEditor.getText());
              //console.debug(schemaSaved)
              this.selectedSchema = o(schemaSaved._id);
              this.dataModelURL = undefined;
            } else if (this.importedSchema) this.schemaEditor.update(this.importedSchema);
            if (mapperRecord.saveSource) {
              // the source the record uses now (its own, or a new version only for it)
              const savedSource = await this.dmmService.getSource(mapperRecord.sourceDataID || null, null, mapperRecord.sourceDataID ? null : mapperRecord._id);
              this.source.sources.push(o(savedSource));
              this.source.sourceBeforeChanges =
                this.source.inputType == 'json' ? JSON.parse(this.source.sourceEditor.getText()) : this.source.csvSourceData;
              console.debug(this.source.sourceBeforeChanges);
              console.debug(savedSource);
              this.source.selectedSource = savedSource._id;
              this.source.sourceDataURL = undefined;
            } else if (this.source.sourceBeforeChanges && !this.isExcel()) this.source.sourceEditor.update(this.source.sourceBeforeChanges);
          }
        });
    } catch (error) {
      console.log(error);
      this.handleError(
        error,
        true,
        this.source.sourceEditor.getText() == ''
          ? 'Empty source'
          : editor.mapperEditor.getText() == ''
            ? 'Empty mapper'
            : this.schemaEditor.getText() == ''
              ? 'Empty schema'
              : 'Error loading JSON'
      );
    }
  }

  updateRecord() {
    let source, map, unsaved;
    try {
      source = JSON.parse(this.source.sourceEditor.getText());
      map = JSON.parse(editor.mapperEditor.getText());
      unsaved = this.unsaved();

      this.dialogService
        .open(CreateMapComponent, {
          context: {
            ...this.setContext(unsaved, map, source, false),
            value: this.mapperRecord,
            name: this.name,
          },
        })
        .onClose.subscribe(async (mapperRecord) => {
          if (mapperRecord) {
            this.mapperRecord = mapperRecord;
            if (!this.savedSchema) this.savedSchema = mapperRecord.saveSchema;
            if (!this.source.savedSource) this.source.savedSource = mapperRecord.saveSource;
            if (mapperRecord.saveSchema) {
              // the schema the record uses now (its own, or a new version only for it)
              const schemaSaved = await this.dmmService.getSchema(mapperRecord.dataModelID || null, null, mapperRecord.dataModelID ? null : mapperRecord._id);
              this.schemas.push(o(schemaSaved));
              this.importedSchema = JSON.parse(this.schemaEditor.getText());
              this.selectedSchema = o(schemaSaved._id);
              this.dataModelURL = undefined;
            }
            if (mapperRecord.saveSource) {
              // the source the record uses now (its own, or a new version only for it)
              const savedSource = await this.dmmService.getSource(mapperRecord.sourceDataID || null, null, mapperRecord.sourceDataID ? null : mapperRecord._id);
              this.source.sources.push(o(savedSource));
              this.source.sourceBeforeChanges =
                this.source.inputType == 'json' ? JSON.parse(this.source.sourceEditor.getText()) : this.source.csvSourceData;
              console.debug(this.source.sourceBeforeChanges);
              this.source.selectedSource = savedSource._id;
              this.source.sourceDataURL = undefined;
            }
          }
        });
    } catch (error) {
      this.handleError(
        error,
        true,
        this.source.sourceEditor.getText() == ''
          ? 'Empty source'
          : editor.mapperEditor.getText() == ''
            ? 'Empty mapper'
            : this.schemaEditor.getText() == ''
              ? 'Empty schema'
              : 'Error loading JSON'
      );
    }
  }

  getSchema() {
    try {
      if (this.tempSchema) return this.tempSchema;
      this.schemaJson = this.schemaEditor?.getText() ? JSON.parse(this.schemaEditor.getText()) : this.exampleSchema;
    } catch (error) {
      this.errorService.openErrorDialog(error);
    }
    return this.schemaJson;
  }

  parsed = false;

  async refParse(subObj) {
    if (!subObj) this.parsed = false;
    const obj2 = subObj ? subObj : this.tempSchema || this.schemaJson;
    for (const key in obj2) {
      if (typeof obj2[key] == 'object' || Array.isArray(obj2[key])) await this.refParse(obj2[key]);
      else if (key.startsWith('$ref') || key.startsWith('dollarref')) {
        this.parsed = true;
      }
    }
    if (!subObj && !this.parsed) {
      return this.tempSchema || this.schemaJson;
    } else {
      return await this.dmmService.refParse(this.tempSchema || this.schemaJson);
    }
  }

  generateMapper(schemaParsed) {
    if (this.map) {
      this.map = JSON.parse(editor.mapperEditor.getText());
      this.oldMap = JSON.parse(JSON.stringify(this.map));
    }
    try {
      this.map = this.getAllNestedProperties(schemaParsed);
      try {
        if (this.map && this.oldMap) this.compareMaps(this.oldMap, this.map);
      } catch (error) {
        this.handleError(error, false, false);
      }
      this.generate_NGSI_ID();
      mapGl = this.map;
      editor.mapperEditor.update(this.map);
      this.selectMap = '---select map---';
    } catch (error) {
      console.error('generateMapper');
      this.handleError(error, false, false);
      if (error?.status == 0 || error?.error?.status == 0) {
        error.statusText = undefined;
        error.message = error.error.message = 'Unable to import schema';
      }
      this.errorService.openErrorDialog(error);
      this.map = { error: 'Some errors occurred during generating map object' };
      this.schemaJson = this.exampleSchema;
    }
    this.showToast('primary', 'Mapper generated', '', false);
  }

  async schemaChanged($event, from) {
    let errors;
    if ($event && $event != '---select schema---') {
      if (this.dataModelURL && from != 'url') {
        this.dataModelURL = undefined;
      }
      if (this.selectedSchema) this.schemaJson = this.selectFilteredSchema();
      if (!this.schemaJson) {
        this.schemaJson = this.exampleSchema;
      }

      try {
        //this.generateMapper(await this.refParse(false))
        if (from == 'DB') this.schemaJson = await this.dmmService.cleanSchema(this.tempSchema || this.schemaJson);
        //TODO clean schema here in frontend or chose a different way to solve $ saving error on DB
        else this.schemaJson = await this.refParse(false);
        this.selectedDataModel = this.schemaJson;
        this.schemaEditor.update(this.selectedDataModel);
      } catch (error) {
        errors = true;
        this.handleError(error, false, false);
        if (error?.status == 0 || error?.error?.status == 0) {
          error.statusText = undefined;
          error.message = error.error.message = 'Unable to import schema';
        }
        this.errorService.openErrorDialog(error);
        this.map = { error: 'Some errors occurred during generating map object' };
        this.schemaJson = this.exampleSchema;
      }
      if (!errors) {
        if (typeof $event == 'string' && !errors) this.importedSchema = JSON.parse(this.schemaEditor.getText());
        this.onKeydownMain($event);
      }
      this.tempSchema = undefined;
    }
    this.showToast('primary', 'Schema loaded', '', false);
  }

  async reset() {
    this.importedSchema = undefined;
    this.source.sourceBeforeChanges = [
      {
        info: 'set your source json here',
      },
    ];
    console.debug(this.source.sourceBeforeChanges);
    this.mapperRecordId = undefined;
    this.dataModelURL = undefined;
    this.inputID = undefined;
    this.name = undefined;
    this.onUpdateInputType('');
    this.mapperRecord = {};
    this.parsed = false;
    this.partialCsv = undefined;
    this.paths = [];
    this.rows = undefined;
    this.savedSchema = undefined;
    this.source.savedSource = undefined;
    this.source.selectedSource = undefined;
    this.schemaFromFile = undefined;
    this.schemaOrMap = 'schema';
    this.source.typeSource = undefined;
    this.tempSchema = undefined;
    this.tempMap = undefined;
    this.source.sourceRef = '';
    this.source.sourceRefFormat = undefined;
    this.schemaRef = '';
    this.schemaRefFormat = undefined;
    this.hideUpdateButton();
    this.selectedPath = undefined;
    this.selectedSchema = '---select schema---';
    this.selectedDataModel = this.exampleSchema;
    const preview = {
      preview: 'set the source, set the json map and click preview to see the output json preview',
    };
    this.source.sourceJson = [
      {
        info: 'set your source json here',
      },
    ];
    this.map = {
      'set a field from the output schema field list': 'set a field from the source input',
    };
    this.oldMap = undefined;
    this.source.sourceEditor.update(this.source.sourceJson);
    editor.mapperEditor.update(this.map);
    this.schemaEditor.update(this.selectedDataModel);
    this.outputEditor.update(preview);
    this.selectMap = '---select map---';
    this.source.csvSourceData = '';
    this.displayCSV(this.source.csvSourceData, this.csvtable, this.separatorItem);
    await this.resetConfigSettings();
    this.source.onUpdatePathForDataMap('', true);
    this.showToast('primary', 'Reset successful', '', false);
  }

  async setSchemaFromFile($event) {
    this.schemaFromFile = $event;
    this.schemaJson = this.schemaFromFile;

    this.map = this.getAllNestedProperties(await this.dmmService.refParse(this.schemaJson));
    mapGl = this.map;
    editor.mapperEditor.update(this.map);

    this.showToast('primary', 'Schema loaded', '', false);
  }

  selectFilteredSchema() {
    try {
      return this.schemas.filter((filteredSchema) => filteredSchema._id == this.selectedSchema)[0].dataModel;
    } catch (error) {
      this.handleError(error, false, false);
      return { error: 'Data model is empty or could not be loaded' };
    }
  }

  async loadMapperList() {
    try {
      this.maps = await this.dmmService.getMaps();
    } catch (error) {
      this.handleError(error, false, false);
      this.maps = [];
      throw error;
    }
  }

  async loadSchemaList() {
    try {
      this.schemas = await this.dmmService.getSchemas();
    } catch (error) {
      this.handleError(error, false, false);
      this.schemas = [];
      throw error;
    }
  }

  updateConfig($event) {
    if ($event) this.transformSettings.delimiter = $event;
    this.configEditor.update(this.transformSettings);
    this.showToast('primary', 'Config updated', '', false);
  }

  async resetConfigSettings() {
    this.confirmMapping();
    try {
      this.transformSettings = await this.dmmService.getConfig();
    } catch (error) {
      this.handleError(error, false, false);
      this.transformSettings = await this.dmmService.getBackupConfig();
    }
    if (this.transformSettings.backup) this.transformSettings = this.transformSettings.backup;
    if (!this.transformSettings.rowEnd) this.transformSettings.rowEnd = 1000;
    !this.configEditor
      ? (this.configEditor = new JSONEditor(this.configEditorContainer, this.options2, this.transformSettings))
      : this.configEditor.update(this.transformSettings);
    this.separatorItem = this.transformSettings.delimiter;
    //this.showToast('basic', 'Config reset', '', false);
  }

  setLoadingMessage(editor, editorContainer, editorOptions) {
    //while (this.loading && this.sleep(3000))
    if (!editor) editor = new JSONEditor(editorContainer, editorOptions, {});
    else editor.update({});
    editor.update({ Loading: '...' });
  }

  async testMapperRecord() {
    this.updateConfigSettings(false);
    this.loading = true;
    this.loaded = false;
    this.setLoadingMessage(this.outputEditor, this.outputEditorContainer, this.outputEditorOptions);
    let output;
    try {
      const m = JSON.parse(editor.mapperEditor.getText());
      m['targetDataModel'] = 'DataModelTemp';
      // Excel: the test maps the rows of the preview (JSON): the sheet is not a field
      if (this.isExcel()) delete m[this.excelSheetKey];
      let source = this.isExcel()
        ? JSON.parse(this.source.sourceEditor.getText())
        : this.source.setSource(JSON.parse(this.source.sourceEditor.getText()), true);
      if (this.source.selectedPath == "features" && source.crs?.properties?.name?.includes("EPSG"))
        this.transformSettings.EPSG_code = parseInt(source.crs.properties.name.split(":").pop())
      console.debug(this.transformSettings.EPSG_code)
      if (source[this.source.selectedPath]) source = source[this.source.selectedPath];
      output = await this.dmmService.transform(
        this.isSdmx() || this.isExcel() ? 'json' : this.source.inputType, // SDMX, Excel: the test maps the rows of the preview
        this.minioObjName,
        this.bucket,
        this.etag,
        source,
        m,
        this.schemaJson,
        this.transformSettings,
        false
      );
    } catch (error) {
      if (!output) output = !error?.status ? { error: 'Service unreachable' } : error.error;
      this.handleError(error, false, false);
    }

    this.loading = false;
    this.loaded = true;
    if (!this.outputEditor) this.outputEditor = new JSONEditor(this.outputEditorContainer, this.outputEditorOptions, output);
    else this.outputEditor.update(output);
    this.showToast('primary', 'Transformed', '', false);
  }

  sleep(delay) {
    return new Promise((resolve) => setTimeout(resolve, delay));
  }

  async toggleLoadingAnimation() {
    this.loading = true;
    console.log('Now waiting');
    await this.sleep(3000);
    this.loading = false;
    console.log('FINISH');
    //await this.toggle()
    //setTimeout(() => this.loading = true, 1000);
    //setTimeout(() => this.loading = false, 3000);
  }

  async transform() {
    this.updateConfigSettings(false);
    let output;
    this.loading = true;
    this.loaded = false;
    this.setLoadingMessage(this.outputEditor, this.outputEditorContainer, this.outputEditorOptions);
    try {
      const m = JSON.parse(editor.mapperEditor.getText()) || this.map;
      m['targetDataModel'] = 'DataModelTemp';
      let source = this.source.setSource(JSON.parse(this.source.sourceEditor.getText()), false);
      if (this.source.selectedPath == "features" && source.crs?.properties?.name?.includes("EPSG"))
        this.transformSettings.EPSG_code = parseInt(source.crs.properties.name.split(":").pop())
      console.debug(this.transformSettings.EPSG_code)
      if (source[this.source.selectedPath]) source = source[this.source.selectedPath];

      output = this.isSdmx()
        ? await this.dmmService.transform(this.source.inputType, undefined, undefined, undefined, { url: this.source.sourceDataURL }, m, this.schemaJson,
          this.sdmxConfig(), true, { decodeFrom: this.source.inputType })
        : this.isExcel()
        // Excel: the file (or its URL), read by the mapper with the sheet of the map
        ? await this.dmmService.transform('excel', undefined, undefined, undefined, this.excel.base64 || { url: this.source.sourceDataURL }, m,
          this.schemaJson, this.transformSettings, true)
        : await this.dmmService.transform(
          this.source.inputType,
          this.minioObjName,
          this.bucket,
          this.etag,
          source,
          m,
          this.schemaJson,
          this.transformSettings,
          true
        );
      let token;
      try {
        token = await this.dmmService.getToken();
      } catch (error) {
        console.error(error);
        token = error.error.text;
      }
      const eventSource = new EventSource(this.config.data_model_mapper.default_mapper_base_url + "/report?authorization=" + token +
        "&id=" + output.id
      );

      let close
      eventSource.onmessage = (event) => {
        this.loading = false;
        this.loaded = true;
        console.log(event)
        if (JSON.parse(event.data).close) {
          eventSource.close();
          close = true
          this.showToast('primary', 'Transformed', '', false);
        }
        else {
          console.log(event.data);
          let report = JSON.parse(event.data).message
          if (!this.outputEditor)
            this.outputEditor = new JSONEditor(this.outputEditorContainer, this.outputEditorOptions, report);
          else
            this.outputEditor.update(report);
        }
      };

      eventSource.onerror = (error) => {
        console.error(error);
        console.error("NOW CLOSING")
        eventSource.close();
        this.loading = false;
        this.loaded = true;
        if (!close)
          this.showToast('primary', 'Error during transform', '', false);
      };

    } catch (error) {
      if (!output)
        if (!error?.status && error?.name == 'HttpErrorResponse') output = { error: 'Service unreachable' };
        else if (error?.status == 413) {
          try {
            output = await this.dmmService.transform(
              this.source.inputType,
              this.minioObjName,
              this.bucket,
              this.etag,
              { url: this.source.sourceDataURL },
              JSON.parse(editor.mapperEditor.getText()),
              this.schemaJson,
              this.transformSettings,
              true
            );
          } catch (error) {
            console.error(error.message);
          }
        } else output = error.error;
      this.handleError(error, false, false);
    }
    //setTimeout(() =>
    //this.loading = false; //, 3000);
    //this.loaded = true;
    try {
      if (Array.isArray(output))
        output.filter((e) => e != null && e != undefined) || { error: 'some errors occurred' };
    } catch (error) {
      console.error(error);
      //output = { error: "some errors occurred" }
    }
    //if (!this.outputEditor) this.outputEditor = new JSONEditor(this.outputEditorContainer, this.outputEditorOptions, output);
    //else this.outputEditor.update(output);
    //this.showToast('primary', 'Transformed', '', false);
  }

  private showToast(type: string, title: string, body: string, preventDuplicates) {
    const config = {
      status: type,
      destroyByClick: true,
      duration: type == "basic" ? 1000 : 2500,
      hasIcon: true,
      position: 'bottom-right',
      preventDuplicates,
    } as Partial<UiToastConfig>;

    this.toastrService.show(body, title, config);
  }

  getAllNestedProperties(obj) {
    const properties = {};

    if (obj.allOf) for (const oneOf of obj.allOf) if (oneOf.properties) obj.properties = { ...obj.properties, ...oneOf.properties };

    if (obj.properties)
      for (const key in obj.properties)
        if (typeof obj.properties[key] == 'object' || (obj.properties[key] && obj.properties[key].properties))
          properties[key] = this.getAllNestedProperties(obj.properties[key]);
        else properties[key] = '';
    else return '';
    return properties;
  }

  compareMaps(oldMap, newMap) {
    for (const key in newMap) {
      if (oldMap && oldMap[key])
        if (typeof newMap[key] == 'object' || Array.isArray(newMap[key])) this.compareMaps(oldMap[key], newMap[key]);
        //if (oldMap[key] && (typeof oldMap[key] == "object" || Array.isArray(typeof oldMap[key])))
        else {
          newMap[key] = JSON.parse(JSON.stringify(oldMap[key]));
        }
    }
    if (this.transformSettings.NGSI_entity) {
      if (oldMap[this.transformSettings.entityNameField])
        newMap[this.transformSettings.entityNameField] = oldMap[this.transformSettings.entityNameField];
      if (!newMap.targetDataModel) newMap.targetDataModel = 'DataModelTemp';
      if (oldMap.type) newMap.type = oldMap.type;
    }
  }

  //skipArrays:Ignore the array part
  //keepObjKeys:Whether to keep the parent object keys

  getKeys(obj, keepObjKeys, skipArrays, keys = [], scope = []) {
    if (Array.isArray(obj)) {
      /*if (!skipArrays) scope.push('[' + obj.length + ']');
      obj.forEach((o) => this.getKeys(o, keepObjKeys, skipArrays, keys, scope), keys);*/
    } else if (obj && typeof obj === 'object' && obj.constructor === Object) {
      Object.keys(obj).forEach((k) => {
        if ((!Array.isArray(obj[k]) && !(typeof obj[k] === 'object')) || keepObjKeys) {
          const path = scope.concat(k).join('.').replace(/\.\[/g, '[');
          if (!keys.includes(path)) keys.push(path);
        }
        this.getKeys(obj[k], keepObjKeys, skipArrays, keys, scope.concat(k));
      }, keys);
    }
    return keys;
  }

  keys = [];

  getKeys_2(obj, key, path) {
    if (key && key != '') obj = obj[key];
    if (typeof obj == 'object' || Array.isArray(obj))
      for (const subKey in obj)
        if (typeof obj[subKey] == 'object' || Array.isArray(obj[subKey]))
          this.getKeys_2(JSON.parse(JSON.stringify(obj)), subKey, path ? path + '.' + subKey : subKey);
        else this.keys.push(path + '.' + subKey);
    else this.keys.push(path);
  }

  onUpdateInputType(event) {
    const divJsonElement = document.getElementById('json-input');
    const divCSVElement = document.getElementById('csv-input');
    const divSdmxElement = document.getElementById('sdmx-input');
    const divExcelElement = document.getElementById('excel-input');

    this.source.inputType = event;
    if (divSdmxElement) divSdmxElement.style.display = this.isSdmx(event) ? 'block' : 'none';
    if (divExcelElement) divExcelElement.style.display = this.isExcel(event) ? 'block' : 'none';

    if (event === 'csv') {
      divCSVElement.style.display = 'block';
      divJsonElement.style.display = 'none';
    } else if (event == 'json' || this.isSdmx(event) || this.isExcel(event)) {
      // SDMX: the editor shows the first rows decoded by the mapper (Load preview); Excel: the first rows of the sheet
      divCSVElement.style.display = 'none';
      divJsonElement.style.display = 'block';
    } else {
      divCSVElement.style.display = 'none';
      divJsonElement.style.display = 'none';
    }
  }

  /* ---- SDMX sources (sdmx-xml, sdmx-csv, sdmx-tsv): a URL decoded by the mapper, as from the Source-Connector ----
   * The editor of the source holds the first rows (previewSdmx): they are the fields of the map modal and the source
   * of the test (Preview, sent as JSON); the transform, the body and the saved map use the URL with decodeOptions. */
  readonly sdmxTypes = ['sdmx-xml', 'sdmx-csv', 'sdmx-tsv'];
  sdmxPreviewRows = 20;
  sdmxLoading = false;

  isSdmx(type = this.source?.inputType): boolean {
    return this.sdmxTypes.indexOf(type) >= 0;
  }

  // the config of an SDMX run: decoded and mapped with the map of this page (not the light maps of assets/maps.js)
  sdmxConfig() {
    return { ...this.transformSettings, newSdmxDecode: true, mappingMode: 'full' };
  }

  sdmxSource() {
    return { sourceDataType: this.source.inputType, sourceDataURL: this.source.sourceDataURL, decodeOptions: { decodeFrom: this.source.inputType } };
  }

  async loadSdmxPreview() {
    const url = (this.source.sourceDataURL || '').trim();
    if (!url) {
      this.showToast('warning', 'URL missing', 'Set the URL of the SDMX source', false);
      return;
    }
    this.source.sourceDataURL = url;
    this.source.selectedSource = undefined;
    this.minioObjName = this.bucket = this.etag = undefined;
    this.sdmxLoading = true;
    try {
      this.updateConfigSettings(false);
      const rows = await this.dmmService.previewSdmx(url, this.source.inputType, this.transformSettings, Number(this.sdmxPreviewRows) || 20);
      if (!rows.length) this.showToast('warning', 'No rows', 'The source has no observations', false);
      this.source.sourceJson = rows.length ? rows : [{ info: 'the source has no observations' }];
      this.source.sourceEditor.update(this.source.sourceJson);
      this.source.sourceBeforeChanges = o(this.source.sourceJson);
      this.source.selectedPath = '';
      this.source.onUpdatePathForDataMap('', true);
      if (rows.length) this.showToast('primary', 'SDMX preview loaded', rows.length + ' rows', false);
    } catch (error) {
      if (!error?.error?.message && error?.message) error.error = { message: error.message };
      this.handleError(error, true, 'Error while reading the SDMX source');
    }
    this.sdmxLoading = false;
  }

  /* ---- Excel sources (.xlsx, .xls): read by the mapper, as CSV (the first row of the sheet gives the columns) ----
   * The file, uploaded (base64) or by URL; the sheet goes in the map as "_sheet_name_from_excel". The editor of the
   * source holds the first rows of the sheet (POST /excel/preview): the fields of the map and the source of the test
   * (Preview, sent as JSON). The transform, the body and the saved source use the file (or the URL). */
  readonly excelSheetKey = '_sheet_name_from_excel';
  excelPreviewRows = 20;
  excel: { name?: string; base64?: string; preview?: ExcelPreview; sheet?: string; url: string; loading: boolean } = { url: '', loading: false };

  isExcel(type = this.source?.inputType): boolean {
    return type === 'excel' || type === 'xlsx' || type === 'xls';
  }

  pickExcelFile(input: HTMLInputElement) {
    input.click();
  }

  async excelFileChosen(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const base64 = await readAsBase64(file);
      this.useExcelFile(base64, file.name);
      this.source.sourceRef = file.name;
      this.source.sourceRefFormat = 'file';
      // a new source, not saved yet
      this.source.sourceBeforeChanges = undefined;
      await this.loadExcelPreview(this.excelSheetFromMap());
    } catch (error) {
      this.handleError(error, true, 'Error while reading the Excel file');
    }
  }

  async loadExcelFromUrl() {
    const url = (this.excel.url || '').trim();
    if (!url) {
      this.showToast('warning', 'URL missing', 'Set the URL of the Excel file', false);
      return;
    }
    this.useExcelFile(undefined, undefined);
    this.source.sourceDataURL = this.excel.url = url;
    this.source.sourceRef = url;
    this.source.sourceRefFormat = 'url';
    this.source.sourceBeforeChanges = undefined;
    await this.loadExcelPreview(this.excelSheetFromMap());
  }

  // the source is this file (or nothing, for a URL): no other source of the DB / MinIO / URL
  private useExcelFile(base64: string, name: string) {
    this.excel.base64 = base64;
    this.excel.name = name;
    this.excel.preview = undefined;
    this.source.csvSourceData = base64;
    this.source.sourceDataURL = undefined;
    this.source.selectedSource = undefined;
    this.minioObjName = this.bucket = this.etag = undefined;
  }

  excelSheetFromMap(): string {
    try {
      return JSON.parse(editor.mapperEditor?.getText() || '{}')?.[this.excelSheetKey];
    } catch {
      return undefined;
    }
  }

  // the sheet in the map ("_sheet_name_from_excel"): the mapper reads that sheet
  private setExcelSheetInMap(sheet: string) {
    if (!editor.mapperEditor || !sheet) return;
    try {
      const map = JSON.parse(editor.mapperEditor.getText() || '{}');
      if (map[this.excelSheetKey] === sheet) return;
      map[this.excelSheetKey] = sheet;
      editor.mapperEditor.update(map);
      this.map = map;
    } catch (error) {
      console.error(error);
    }
  }

  async loadExcelPreview(sheet?: string) {
    const body = this.excel.base64
      ? { sourceData: this.excel.base64 }
      : this.source.sourceDataURL
        ? { sourceDataURL: this.source.sourceDataURL }
        : undefined;
    if (!body) {
      this.showToast('warning', 'Excel file missing', 'Upload an Excel file or set its URL', false);
      return;
    }
    this.excel.loading = true;
    try {
      const preview = await this.dmmService.excelPreview({ ...body, sheet, rows: Number(this.excelPreviewRows) || 20 });
      this.excel.preview = preview;
      this.excel.sheet = preview.sheet;
      this.source.sourceJson = preview.rows.length ? preview.rows : [{ info: 'the sheet has no rows' }];
      this.source.sourceEditor.update(this.source.sourceJson);
      this.source.selectedPath = '';
      this.source.onUpdatePathForDataMap('', true);
      // the fields of the map: all the columns of the sheet (the first rows can miss the empty cells)
      mapOptionsGl = preview.columns.length ? preview.columns : ['---no columns in the sheet---'];
      this.setMapEditor(true);
      this.setExcelSheetInMap(preview.sheet);
      this.showToast('primary', this.translate('general.excel.loaded'), `${preview.sheet}: ${preview.total} rows`, false);
    } catch (error) {
      if (!error?.error?.message && typeof error?.error === 'string') error.error = { message: error.error };
      this.handleError(error, true, 'Error while reading the Excel file');
    }
    this.excel.loading = false;
  }

  async excelSheetChanged(sheet: string) {
    if (sheet && sheet !== this.excel.sheet) await this.loadExcelPreview(sheet);
  }

  // a mapper record with an Excel source: the file (saved in the record or in the DB) or its URL, and its sheet
  private async loadExcelOfMap(mapSettings) {
    const data = typeof mapSettings.sourceData === 'string' && isExcelBase64(mapSettings.sourceData) ? mapSettings.sourceData : undefined;
    this.excel = { url: this.source.sourceDataURL || '', loading: false, base64: data?.replace(/^data:[^,]*;base64,/, '') };
    this.source.csvSourceData = this.source.sourceBeforeChanges = this.excel.base64;
    if (this.excel.base64 || this.source.sourceDataURL) await this.loadExcelPreview(this.excelSheetFromMap());
  }

  private translate(key: string): string {
    return this.translateService ? (this.translateService.instant(key) as string) : key;
  }

  /* ---- guided editor of the output schema (dialog-schema-builder) ---- */
  openSchemaBuilder() {
    let current;
    try {
      current = JSON.parse(this.schemaEditor.getText());
    } catch (error) {
      current = undefined;
    }
    if (current && current.info && !current.properties) current = undefined; // the placeholder of an empty step
    this.dialogService
      .open(DialogSchemaBuilderComponent, { context: { schema: current }, closeOnBackdropClick: false })
      .onClose.subscribe((schema) => {
        if (schema) this.useBuiltSchema(schema);
      });
  }

  // the schema of the editor goes in the Schema step as a raw schema (no longer the one of the DB or of a URL)
  useBuiltSchema(schema) {
    this.selectedSchema = '---select schema---';
    this.dataModelURL = undefined;
    this.tempSchema = undefined;
    this.schemaRef = '';
    this.schemaJson = this.selectedDataModel = schema;
    this.schemaEditor.update(schema);
    this.onKeydownMain(undefined);
    this.generateMapper(o(schema));
    this.showToast('primary', 'Schema applied', 'The map has the fields of the new schema', false);
  }

  /* ---- mock source, for when there is no source yet (as the EU LDT Data Modeller) ----
   * N objects that follow a schema OF THE INPUT, chosen among the data models of the DB or loaded from a file (or URL),
   * put in the source as JSON. Not the schema of the Schema step: that one describes the output, and a source built
   * from it would have the same structure as the output, a map from a thing to itself. */
  mockCount = 10;
  mockSchemaId: string; // a data model of the DB
  mockSchemaFile: any; // a schema loaded from a file / URL
  mockSchemaName = '';

  mockSchemaChanged(id) {
    this.mockSchemaId = id;
    this.mockSchemaFile = undefined;
    this.mockSchemaName = this.schemas?.find((schema) => schema._id == id)?.name || '';
  }

  uploadMockSchema() {
    this.dialogService
      .open(DialogImportComponent, { context: { type: 'json schema of the source' } })
      .onClose.subscribe((result: { content: string; source: string }) => {
        if (!result?.content) return;
        try {
          const schema = typeof result.content == 'string' ? JSON.parse(result.content) : result.content;
          this.mockSchemaFile = Array.isArray(schema) ? schema[0] : schema;
          this.mockSchemaId = undefined;
          this.mockSchemaName = result.source || 'file';
          this.showToast('primary', 'Schema of the source loaded', this.mockSchemaName, false);
        } catch (error) {
          this.handleError(error, true, 'The file is not a JSON schema');
        }
      });
  }

  private async mockSchema() {
    if (this.mockSchemaFile) return this.mockSchemaFile;
    if (!this.mockSchemaId) return undefined;
    const dataModel = this.schemas?.find((schema) => schema._id == this.mockSchemaId)?.dataModel;
    return dataModel ? await this.dmmService.cleanSchema(o(dataModel)) : undefined; // as schemaChanged does for the DB
  }

  async generateMockSource() {
    let schema;
    try {
      schema = await this.mockSchema();
    } catch (error) {
      this.handleError(error, true, 'The schema of the source could not be loaded');
      return;
    }
    if (!schema || (!schema.properties && !schema.allOf && !schema.$ref && !schema.items)) {
      this.showToast('warning', 'No schema of the source', 'Choose a schema of the DB or load one from a file', false);
      return;
    }
    try {
      if (/"\$ref"\s*:\s*"(?!#)/.test(JSON.stringify(schema))) schema = await this.dmmService.refParse(o(schema)); // remote $ref
    } catch (error) {
      this.handleError(error, false, false); // local $ref only, the others give strings
    }
    // a schema of an array of objects: the rows follow its items
    const rowSchema = schema.type == 'array' && schema.items ? { ...schema.items, $defs: schema.$defs, definitions: schema.definitions } : schema;
    const rows = generateMock(rowSchema, Math.min(Math.max(Number(this.mockCount) || 10, 1), 1000), { seed: Date.now() % 100000 });
    this.onUpdateInputType('json');
    this.source.selectedSource = undefined;
    this.source.sourceDataURL = undefined;
    this.source.sourceRef = '';
    this.minioObjName = this.bucket = this.etag = undefined;
    this.source.sourceJson = rows;
    this.source.sourceEditor.update(rows);
    this.source.selectedPath = '';
    this.source.onUpdatePathForDataMap('', true);
    this.showToast('primary', 'Mock source generated', rows.length + ' rows from ' + (this.mockSchemaName || 'the schema'), false);
  }

  tempMap = { temp: undefined };

  deepInPath(path, value, map) {
    //for (let sub of path)
    if (path[1]) {
      const sub = path.shift();
      map[sub] = this.deepInPath(path, value, map[sub]); // = this.deepInPath(path, value, map[sub])
      return map[sub];
    } else {
      map[path] = value;
      return map;
    }
  }

  setMapGl() {
    mapGl = JSON.parse(editor.mapperEditor.getText());
    return mapGl;
  }

  updateMapper(path, value, map) {
    //, mapperEditor) {
    const deepInPath = (path, value, map) => {
      //for (let sub of path)
      if (path[1]) {
        const sub = path.shift();
        map[sub] = deepInPath(path, value, map[sub]); // = this.deepInPath(path, value, map[sub])
        return map[sub];
      } else {
        map[path] = value;
        return map;
      }
    };
    //let fixedPath = ""
    if (path[1]) {
      map[path[0]] = deepInPath(path, value, map);
    } else map[path] = value;
    try {
      editor.mapperEditor.update(map);
    } catch (error) {
      this.handleError(error, false, false);
      //editor.mapperEditor.update(map)
    }

    this.showToast('primary', 'Mapper updated', '', false);
  }

  setMapEditor(justOptions) {
    const updateMapper = this.updateMapper;
    const setMapGl = this.setMapGl;
    const dialogService = this.dialogService;

    //let map = this.map
    mapGl = this.map;
    //editor.mapperEditor = editor.mapperEditor
    try {
      this.options2 = {
        mode: 'tree',
        modes: ['tree', 'code', 'view', 'preview'], // allowed modes
        onModeChange: function (newMode, oldMode) { },

        onCreateMenu: function (items, node) {
          const path = node.path;

          // log the current items and node for inspection
          //console.log('items:', items, 'node:', node)

          const selectPath = path;
          function pathToMap() {
            //this.m = mOptions
            dialogService
              .open(DialogDataMapComponent, {
                context: { mapOptions: mapOptionsGl, selectPath: selectPath, map: mapGl },
              })
              .onClose.subscribe((value) => {
                if (value) updateMapper(selectPath, value ? value[0] : '', setMapGl()); //, mapperEditor)// value[1] is the map
              });
          }

          if (path) {
            // items.push instead items = if you want to maintain other menu options
            items = [
              {
                text: 'Map', // the text for the menu item
                title: 'Put the map with source', // the HTML title attribute
                className: 'example-class',
                click: pathToMap, // the function to call when the menu item is clicked
              },
            ];
          }

          items.forEach(function (item, index, items) {
            if ('submenu' in item) {
              // if the item has a submenu property, it is a submenu heading
              // and contains another array of menu items. Let's colour
              // that yellow...
              items[index].className += ' submenu-highlight';
            } else {
              // if it's not a submenu heading, let's make it colorful
              items[index].className += ' rainbow';
            }
          });

          // note that the above loop isn't recursive, so it only alters the classes
          // on the top-level menu items. To also process menu items in submenus
          // you should iterate through any "submenu" arrays of items if the item has one.

          // next, just for fun, let's remove any menu separators (again just at the
          // top level menu). A menu separator is an item with a type : 'separator'
          // property
          items = items.filter(function (item) {
            return item.type !== 'separator';
          });

          // finally we need to return the items array. If we don't, the menu
          // will be empty.
          return items;
        },
      };
    } catch (error) {
      this.handleError(error, false, false);
      console.error('Error during map setting set');
    }

    if (!editor.mapperEditor && !justOptions) editor.mapperEditor = new JSONEditor(this.mapperEditorContainer, this.options2, this.map);
    else if (!justOptions) editor.mapperEditor.update(this.map);
    if (editor.mapperEditor) this.map = JSON.parse(editor.mapperEditor.getText());
  }

  async buildSnippet() {
    const source = this.source.inputType == 'json' ? JSON.parse(this.source.sourceEditor.getText()) : this.source.csvSourceData;
    let token;
    try {
      token = await this.dmmService.getToken();
    } catch (error) {
      console.error(error);
      token = error.error.text;
    }

    const body = this.isNotNew
      ? this.isSdmx()
        ? { ...this.sdmxSource(), mapID: this.mapperRecord.mapperRecordId }
        : {
          sourceData: source,
          mapID: this.mapperRecord.mapperRecordId,
        }
      : this.bodyBuilder(source);

    return (
      "curl -X POST \\\n'".concat(this.config.data_model_mapper.default_mapper_url) +
      '\' \\\n-H "Accept:application/json" \\\n' +
      '-H "Authorization:Bearer ' +
      token +
      '" \\\n' +
      "-H 'Content-Type: application/json' \\\n" +
      "-d '" +
      JSON.stringify(body) +
      "'"
    );
  }

  bodyBuilder(source) {

    console.debug(this.source.selectedPath, source?.crs?.properties?.name)
    if (this.source.selectedPath == "features" && source?.crs?.properties?.name?.includes("EPSG"))
      this.transformSettings.EPSG_code = parseInt(source.crs.properties.name.split(":").pop())

    const body = {
      sourceDataType: this.source.inputType,
      path: this.selectedPath,
      mapData: JSON.parse(editor.mapperEditor.getText()),
      config: this.transformSettings,
    };
    if (this.differences(this.importedSchema, JSON.parse(this.schemaEditor.getText())) || this.rawSchema())
      body['dataModel'] = JSON.parse(this.schemaEditor.getText());
    else {
      if (this.selectedSchema && this.selectedSchema != '---select schema---') body['dataModelID'] = this.selectedSchema;
      body['dataModelURL'] = this.dataModelURL;
    }
    if (this.isSdmx()) {
      // SDMX: the URL, decoded by the mapper; not the rows of the preview
      body.config = this.sdmxConfig();
      return Object.assign(body, this.sdmxSource());
    }
    if (
      this.differences(
        this.source.sourceBeforeChanges,
        this.source.inputType == 'json' ? JSON.parse(this.source.sourceEditor.getText()) : this.source.csvSourceData
      ) ||
      this.rawSource()
    )
      //TODO verify
      body['sourceData'] = this.source.setSource(source, true);
    else {
      body['sourceDataURL'] = this.source.sourceDataURL;
      if (this.minioObjName)
        body['sourceDataMinio'] = {
          name: this.minioObjName,
          bucket: this.bucket,
          etag: this.etag,
        };
      else body['sourceDataID'] = this.source.selectedSource;
    }
    //this.showToast('primary', 'Body set', '', true);
    return body;
  }

  saveAsFile(component): void {
    const source = JSON.parse(this.source.sourceEditor.getText());
    this.dialogClosed = false
    this.dialogService.open(component).onClose.subscribe((content) => {
      console.debug(content)
      console.assert(content)
      if (content == 'file') this.saveFile(JSON.stringify(this.bodyBuilder(source)), 'json');
      else if (content == 'snippet') this.saveFile(this.buildSnippet(), 'bash');
      this.dialogClosed = true
    })
  }

  download() {
    this.saveFile(this.outputEditor.getText(), 'json');
  }

  async saveFile(model, type): Promise<void> {
    const filename = (this?.name || this?.mapperRecord?.name || 'exportedFile') + '.' + type,
      blob = new Blob([model], {
        type: 'application/json;charset=utf-8',
      });

    if (window.navigator && (window.navigator as any).msSaveOrOpenBlob) {
      (window.navigator as any).msSaveOrOpenBlob(blob, filename);
    } else {
      const a = document.createElement('a');
      a.download = filename;
      a.href = URL.createObjectURL(blob);
      a.dataset.downloadurl = ['text/plain', a.download, a.href].join(':');

      a.dispatchEvent(
        new MouseEvent('click', {
          view: window,
          bubbles: true,
          cancelable: false,
        })
      );
    }
  }

  confirmMapping() {
    try {
      mapGl = this.map = JSON.parse(editor.mapperEditor.getText());
    } catch (error) {
      error.message == "Cannot read properties of undefined (reading 'getText')" ? console.log() : this.handleError(error, false, false);
    }
  }

  handleError(error, modal, message) {
    if (message) {
      console.error(message);
      error.message += '. ' + message;
      if (!error.error) error.error = { message };
      else error.error.message += '. ' + message;
    } else console.error(error?.message || error?.error?.message || error?.statusText || error);
    if (modal) this.errorService.openErrorDialog(error);
    //console.error(error)
  }

  generate_NGSI_ID() {
    if (!this.map || typeof this.map != 'object') this.map = {};
    if (this.transformSettings.NGSI_entity) {
      if (!this.map[this.transformSettings.entityNameField]) mapGl = this.map[this.transformSettings.entityNameField] = '';
      if (!this.map.targetDataModel) mapGl = this.map.targetDataModel = 'DataModelTemp';
      if (!this.map.type) mapGl = this.map.type = '';
      editor.mapperEditor.update(this.map);
    } else {
      //if (this.map[this.transformSettings.entityNameField] || typeof this.map[this.transformSettings.entityNameField] == 'string')
      mapGl = this.map[this.transformSettings.entityNameField] = undefined;
      mapGl = this.map.type = undefined;
      //if (this.map.targetDataModel)
      mapGl = this.map.targetDataModel = undefined;
      editor.mapperEditor.update('m');
      editor.mapperEditor.update(this.map);
    }
  }

  updateConfigSettings(touchMap) {
    const backSet = JSON.parse(JSON.stringify(this.transformSettings));
    try {
      if (touchMap) this.confirmMapping();
      this.transformSettings = JSON.parse(this.configEditor.getText());
      this.separatorItem = this.transformSettings.delimiter;
      if (touchMap) this.generate_NGSI_ID();
      if (touchMap) this.generateMapper(this.getSchema());
    } catch (error) {
      this.transformSettings = backSet;
      this.configEditor.update(this.transformSettings);
    }
    //this.showToast('basic', 'Config updated', '', false);
  }

  async mapChanged($event, settingsFromFile) {
    if (settingsFromFile || ($event && $event != '---select map---')) {
      let mapSettings;

      if ($event && $event != '---select map---') mapSettings = this.maps.filter((filteredMap) => filteredMap._id == $event)[0];
      else mapSettings = JSON.parse(settingsFromFile);

      this.onUpdateInputType(mapSettings?.sourceDataType);

      if (mapSettings?.config) this.newConfig(mapSettings?.config);
      else this.resetConfigSettings();

      if (mapSettings.sourceDataID && !mapSettings.sourceData && !this.source.emptySource) {
        this.source.selectedSource = mapSettings.sourceDataID;
        try {
          mapSettings.sourceData = await this.source.source(); //TODO maybe source is already loaded. Check this.source.sourceEditor.getText()
          this.source.sourceBeforeChanges = o(mapSettings.sourceData);
          console.debug(this.source.sourceBeforeChanges);
        } catch (error) {
          if (error.message == "Cannot read properties of undefined (reading 'source')") error.message = 'Source could not be loaded';
          this.handleError(error, false, false);
          mapSettings.sourceData = { error: 'source is empty or could not be loaded' };
          this.source.sourceBeforeChanges = o(mapSettings.sourceData);
          console.debug(this.source.sourceBeforeChanges);
        }
      } else if (mapSettings.sourceDataMinio && !mapSettings.sourceData && !this.source.emptySource) {
        this.source.selectedSource = mapSettings.sourceDataMinio.etag;
        try {
          mapSettings.sourceData = await this.dmmService.getMinioObject(mapSettings.sourceDataMinio.bucket, mapSettings.sourceDataMinio.name); //TODO maybe source is already loaded. Check this.source.sourceEditor.getText()
          this.source.sourceBeforeChanges = o(mapSettings.sourceData);
          console.debug(this.source.sourceBeforeChanges);
        } catch (error) {
          if (error.message == "Cannot read properties of undefined (reading 'source')") error.message = 'Source could not be loaded';
          this.handleError(error, false, false);
          mapSettings.sourceData = { error: 'source is empty or could not be loaded' };
          this.source.sourceBeforeChanges = o(mapSettings.sourceData);
          console.debug(this.source.sourceBeforeChanges);
        }
      } else if (mapSettings.sourceDataURL && !mapSettings.sourceData && !this.source.emptySource && this.isExcel(mapSettings.sourceDataType)) {
        // Excel by URL: read by the mapper (loadExcelOfMap)
        this.source.sourceDataURL = mapSettings.sourceDataURL;
        if (this.source.selectedSource) this.source.selectedSource = undefined;
      } else if (mapSettings.sourceDataURL && !mapSettings.sourceData && !this.source.emptySource && this.isSdmx(mapSettings.sourceDataType)) {
        // the whole dataset in the browser: no. The rows come from Load preview
        this.source.sourceDataURL = mapSettings.sourceDataURL;
        if (this.source.selectedSource) this.source.selectedSource = undefined;
        mapSettings.sourceData = [{ info: 'SDMX source: Load preview reads its first rows' }];
        this.source.sourceBeforeChanges = o(mapSettings.sourceData);
      } else if (mapSettings.sourceDataURL && !mapSettings.sourceData && !this.source.emptySource) {
        this.source.sourceDataURL = mapSettings.sourceDataURL;
        if (this.source.selectedSource) this.source.selectedSource = undefined;
        try {
          mapSettings.sourceData = await this.dmmService.getRemoteSource(mapSettings.sourceDataURL, mapSettings.sourceDataType);
          this.source.sourceBeforeChanges = o(mapSettings.sourceData);
          console.debug(this.source.sourceBeforeChanges);
        } catch (error) {
          this.handleError(error, false, false);
          mapSettings.sourceData = { error: 'some errors occurred when downloading remote source' };
          this.source.sourceBeforeChanges = o(mapSettings.sourceData);
        }
      } else if (!mapSettings.sourceData) {
        mapSettings.sourceData = this.source.exampleSource;
        this.source.sourceBeforeChanges = o(mapSettings.sourceData);
        console.debug(this.source.sourceBeforeChanges);
        this.source.csvSourceData = ''; //TODO verify if this is sufficient
        this.updateCSVTable();
        this.source.sourceEditor.update(mapSettings.sourceData);
      } else {
        this.source.sourceBeforeChanges = o(mapSettings.sourceData);
        console.debug(this.source.sourceBeforeChanges);
      }

      if (mapSettings.dataModelID && !mapSettings.dataModel) {
        this.selectedSchema = mapSettings.dataModelID;
        mapSettings.dataModel = await this.selectFilteredSchema();
        this.importedSchema = o(mapSettings.dataModel);
        if (!mapSettings.dataModel) {
          mapSettings.dataModel = { error: 'schema is empty or could not be loaded' };
          this.importedSchema = o(mapSettings.dataModel);
        }
      } else if (mapSettings.dataModelURL && !mapSettings.dataModel) {
        this.dataModelURL = mapSettings.dataModelURL;
        if (this.selectedDataModel) this.selectedDataModel = undefined;
        try {
          mapSettings.dataModel = await this.dmmService.getRemoteSource(mapSettings.dataModelURL, 'json');
          this.importedSchema = o(mapSettings.dataModel);
        } catch (error) {
          this.handleError(error, false, false);
          mapSettings.dataModel = { error: 'Some errors occurred when downloading remote schema' };
          this.importedSchema = o(mapSettings.dataModel);
        }
      }

      this.schemaJson = mapSettings.dataModel;
      this.importedSchema = o(mapSettings.dataModel);

      if (mapSettings.sourceDataType == 'json' && !this.source.emptySource) {
        //this.source.sourceJson = this.source();
        this.source.sourceEditor.update(mapSettings.sourceData); //TODO maybe source editor is already updated. Check this.source.sourceEditor.getText()
        if (mapSettings.path || mapSettings.path == '') {
          this.selectedPath = mapSettings.path;
          mapOptionsGl = this.selectMapJsonOptions(this.source.sourceEditor.getText(), mapSettings.path);
        } else {
          this.selectedPath = '';
          mapOptionsGl = this.selectMapJsonOptions(this.source.sourceEditor.getText(), '');
        }
        //if (mapSettings.path) this.paths = this.selectMapJsonOptions(this.source.sourceEditor.getText(), '')
        //else
        this.paths = this.selectMapJsonOptions(this.source.sourceEditor.getText(), '');
        if (mapSettings.path) this.source.onUpdatePathForDataMap(mapSettings.path, false);
        else this.source.onUpdatePathForDataMap('', true);
      } else if (mapSettings.sourceDataType == 'csv' && !this.source.emptySource) {
        this.source.sourceBeforeChanges = this.source.csvSourceData =
          typeof mapSettings.sourceData == 'string' ? mapSettings.sourceData : JSON.stringify(mapSettings.sourceData);
        console.debug(this.source.sourceBeforeChanges);
        this.updateCSVTable();
      } else if (this.isSdmx(mapSettings.sourceDataType) && !this.source.emptySource) {
        this.source.sourceEditor.update(mapSettings.sourceData);
        if (Array.isArray(mapSettings.sourceData) && !mapSettings.sourceData[0]?.info) this.source.onUpdatePathForDataMap('', true);
      } else if (this.isExcel(mapSettings.sourceDataType)) {
        // after the map (its sheet): loadExcelOfMap below
      } else if (!this.source.emptySource) this.onUpdateInputType('');

      this.sharedRecord = !!this.authService?.isReadOnly(mapSettings);
      mapGl = this.map = mapSettings.map || mapSettings.mapData;
      this.mapperRecord = {};
      if (mapSettings._id) this.mapperRecord.mapperRecordId = mapSettings._id;
      if (mapSettings.name) this.name = mapSettings.name;
      console.debug(mapSettings.description);
      if (mapSettings.description) this.mapperRecord.description = mapSettings.description;
      if (mapSettings?.status) this.mapperRecord.status = mapSettings?.status;
      if (this.mapperRecord.mapperRecordId) this.isNotNew = true;
      editor.mapperEditor.update(this.map);
      this.selectedSchema = '---select schema---';
      this.source.selectedSource = undefined;
      //this.loading = true
      //this.loaded = false
      this.setLoadingMessage(this.schemaEditor, this.schemaEditorContainer, this.schemaOptions);
      if (mapSettings.dataModel) this.schemaEditor.update(await this.dmmService.cleanSchema(mapSettings.dataModel));
      //this.loading = false
      //this.loaded = true
      if (this.isExcel(mapSettings.sourceDataType) && !this.source.emptySource) await this.loadExcelOfMap(mapSettings);
    }

    this.showToast('primary', 'Map changed', '', false);
  }

  newConfig(config: any) {
    this.transformSettings = config;
    this.configEditor.update(config);
    if (config?.delimiter) this.separatorItem = config?.delimiter;
  }

  updateCSVTable() {
    try {
      this.displayCSV(this.source.csvSourceData, this.csvtable, this.separatorItem);
      mapOptionsGl = this.source.csvSourceData.slice(0, this.source.csvSourceData.indexOf('\n')).split(this.separatorItem);
      this.setMapEditor(true);
    } catch (error) {
      if (this.source.inputType != 'json') this.handleError(error, false, false);
    }
  }

  verifyRoot($event) {
    return $event == '.root$$$';
  }

  import(field, typeSource: string): void {
    this.source.typeSource = typeSource;
    this.dialogService
      .open(DialogImportComponent, field == 'map' ? { context: { map: true } } : { context: { type: typeSource } })
      .onClose.subscribe(async (result: { content: string; source: string; format: string; mapSettings }) => {
        if (result?.mapSettings) this.mapChanged(false, result.mapSettings);
        else if (result && result?.content) {
          if (typeSource == 'csv') {
            this.source.sourceRef = result?.source;
            this.source.sourceRefFormat = result?.format;
            if (this.source.sourceRefFormat == 'url') this.source.sourceDataURL = result.source;
            this.source.csvSourceData = result.content;
            this.displayCSV(this.source.csvSourceData, this.csvtable, this.separatorItem);
            mapOptionsGl = this.source.csvSourceData.slice(0, this.source.csvSourceData.indexOf('\n')).split(this.separatorItem);
            if (this.source.selectedSource) this.source.selectedSource = undefined;
            this.source.sourceBeforeChanges = this.source.csvSourceData;
            console.debug(this.source.sourceBeforeChanges);
          } else if (field == 'source') {
            this.source.sourceRef = result?.source;
            this.source.sourceRefFormat = result?.format;
            if (this.source.sourceRefFormat == 'url') {
              this.source.sourceDataURL = result.source;
              if (this.source.selectedSource) this.source.selectedSource = undefined;
            }
            if (!this.source.sourceEditor) {
              this.source.sourceEditor = new JSONEditor(this.source.sourceEditorContainer, this.source.sourceOptions, JSON.parse(result.content));
              this.source.sourceBeforeChanges = JSON.parse(result.content);
              console.debug(this.source.sourceBeforeChanges);
            } else
              try {
                this.source.sourceEditor.setText(result.content);
                if (this.source.selectedSource) this.source.selectedSource = undefined;
                this.source.sourceBeforeChanges = [
                  {
                    info: 'set your source json here',
                  },
                ];
                console.debug(this.source.sourceBeforeChanges);
              } catch (error) {
                this.handleError(error, false, false);
                this.source.sourceEditor.update({ message: 'you must import a valid json' });
              }

            try {
              mapOptionsGl = this.selectMapJsonOptions(this.source.sourceEditor.getText(), '');
              this.paths = this.selectMapJsonOptions(result.content, '');
            } catch (error) {
              this.handleError(error, false, false);
            }

            this.source.onUpdatePathForDataMap('', true);
          } else if (field == 'schema') {
            this.schemaRef = result?.source;
            this.schemaRefFormat = result?.format;
            if (this.schemaRefFormat == 'url') {
              this.dataModelURL = result.source;
              this.selectedSchema = '---select schema---';
            }
            try {
              this.tempSchema = JSON.parse(result.content);
            } catch (error) {
              this.handleError(error, false, false);
              this.schemaJson = { error: 'import a valid schema' };
            }
            this.schemaChanged(this.getSchema(), 'url');
          }
        }
        //this.showToast('primary', 'Import done', '', false);
      });
  }

  properties;

  canGenerateSchema;

  onKeydownMain($event) {
    this.canGenerateSchema = true;
  }

  updateBody() {
    this.bodyEditor.update(
      this.isNotNew && this.isSdmx()
        ? { ...this.sdmxSource(), mapID: this.mapperRecord.mapperRecordId }
        : this.isNotNew
        ? {
          sourceData: this.source.inputType == 'json' ? JSON.parse(this.source.sourceEditor.getText()) : this.source.csvSourceData,
          mapID: this.mapperRecord.mapperRecordId,
        }
        : this.bodyBuilder(this.source.inputType == 'json' ? JSON.parse(this.source.sourceEditor.getText()) : this.source.csvSourceData)
    );
    //this.showToast('primary', 'Body set', '', true);
  }

  async updateCurl() {
    //while (curl != this.buildSnippet().replace("\\", " "))
    //curl = this.buildSnippet().replace("\\", " ")
    this.curl = await this.buildSnippet();
    //this.showToast('primary', 'Curl set', '', false);
    //this.curlEditor.update(this.buildSnippet())
  }

  onKeydownReactive($event) {
    try {
      const schema = JSON.parse(this.schemaEditor?.getText());
      if (
        //( &&!this.schemaJson?.properties
        schema?.properties ||
        schema?.allOf?.filter((o) => o?.properties)[0] ||
        schema?.anyOf?.filter((o) => o?.properties)[0]
        //)
      ) {
        this.schemaJson = schema;
        //if (!this.schemaJson.properties) {
        this.properties = true;
        //this.schemaEditor.update(this.schemaJson)
        //}
      }
    } catch (error) {
      this.properties = false;
      if (!error.message.startsWith('Expected') && !error.message.startsWith('Unexpected')) this.handleError(error, false, false);
    }
  }

  selectMapJsonOptions(content: string, path: string): string[] {
    console.debug("selectJsonMapOptions")
    let options = [];
    let allMapOptions = [];
    let arrayTemp;
    let arrayTemp2 = JSON.parse(content);
    let root = false;
    if (path == '') root = true;
    if (Array.isArray(JSON.parse(content)[path]) || (root && Array.isArray(JSON.parse(content)))) {
      if (root && Array.isArray(JSON.parse(content)))
        for (const element of JSON.parse(content)) {
          arrayTemp = [element];
          arrayTemp2 = arrayTemp;
          allMapOptions = allMapOptions.concat(this.getKeys(_.get(arrayTemp2, path + '[0]', arrayTemp2), true, true));
        }
      else
        for (const element of JSON.parse(content)[path]) {
          arrayTemp = [element];
          arrayTemp2[path] = arrayTemp;
          allMapOptions = allMapOptions.concat(this.getKeys(_.get(arrayTemp2, path + '[0]', arrayTemp2), true, true));
        }
      options = allMapOptions.filter((item, pos) => allMapOptions.indexOf(item) === pos);
      return options;
    }
    return this.getKeys(_.get(JSON.parse(content), path + '[0]', JSON.parse(content)), true, true);
  }

  displayCSV(csvData: string, element: HTMLElement, separator: string) {
    // Split the CSV data into an array of rows
    const divElement = document.createElement('div');
    divElement.style.overflowY = 'auto';
    divElement.style.height = '200px';

    this.rows = csvData?.split('\n');

    // Create a table element
    const table = document.createElement('table');
    table.className = 'table table-striped';

    // Loop through each row in the CSV data
    this.rows?.forEach((rowData, index) => {
      // Split the row into an array of cells
      const cells = rowData.split(separator);

      // Create a table row element

      const row = document.createElement(index === 0 ? 'thead' : 'tr');

      // Loop through each cell in the row and add it to the table cell element
      cells.forEach((cellData) => {
        const cell = document.createElement(index === 0 ? 'th' : 'td');
        cell.textContent = cellData;
        row.appendChild(cell);
      });

      // Add the row to the table
      table.appendChild(row);
    });

    // Add the table to the document

    divElement.appendChild(table);
    element.textContent = '';
    element.appendChild(divElement);
  }
}
