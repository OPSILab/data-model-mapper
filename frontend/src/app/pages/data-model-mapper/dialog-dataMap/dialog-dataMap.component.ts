import { Component, EventEmitter, Input, OnInit, Output, ChangeDetectionStrategy } from '@angular/core';
import { UiDialogRef } from '../../../ui';
import { Observable } from 'rxjs';
import { LocalDataSource } from 'angular2-smart-table';

@Component({
  standalone: false,
  selector: 'ngx-dialog-import-prompt',
  templateUrl: 'dialog-dataMap.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['dialog-dataMap.component.scss'],
})
export class DialogDataMapComponent implements OnInit {
  //private appConfig: AppConfig;
  selectedProp; //= 'Json';
  map;
  spreadProps = '';
  selectedProps = [];
  public settings: unknown;
  selectedItem = {
    direct: undefined,
    concat: undefined,
    static: undefined,
    array: undefined,
    forEach: false,
    // true: encode:base64:[...] of the chosen values; 'all': encode:base64:concat:<separator> of every scalar field
    base64: false as boolean | 'all',
  };
  inputMode: 'single' | 'multi' | 'concat' | 'foreach' = 'single';
  // 'concat': the values of the list joined into one text, concat:[...] (a 'multi' list on an array field stays an array)
  joinAsText = false;
  // foreach:<forEachArray>,toarray:<forEachFields>
  forEachArray = '';
  forEachFields = '';
  concatSeparator = '';
  errorMessage = '';

  get encodeList(): boolean {
    return this.selectedItem.base64 === true;
  }

  get encodeAll(): boolean {
    return this.selectedItem.base64 === 'all';
  }

  get forEachExpression(): string {
    const fields = this.forEachFields
      .split(',')
      .map((field) => field.trim())
      .filter((field) => field !== '');
    return 'foreach:' + this.forEachArray + ',toarray:' + fields.join(',');
  }

  get forEachComplete(): boolean {
    return !!this.forEachArray && this.forEachFields.split(',').some((field) => field.trim() !== '');
  }
  options = ['direct', 'concat', 'static', 'array'];
  selectedOption;
  elements = [0];
  dataMap;

  //@Input()
  mapOptions: string[];
  @Input() selectPath: string;
  @Output() editedValue = new EventEmitter<unknown>();
  filteredMapOptions$: Observable<string[]>;
  source: LocalDataSource = new LocalDataSource();

  constructor(
    protected ref: UiDialogRef<DialogDataMapComponent> //, //private errorService: ErrorDialogService,
  ) {}


  onChangeStatic(value) {
    this.selectedProp = 'static:' + value;
  }

  static() {
    this.selectedProps.push('static:' + this.selectedProp);
  }

  cancel(): void {
    this.ref.close();
  }

  reset() {
    this.selectedProps = [];
    this.spreadProps = '';
  }

  concat() {
    if (this.selectedItem.static) this.selectedProps.push('static:' + this.selectedProp);
    else this.selectedProps.push(this.selectedProp);
    this.selectedProp = '';
    this.spreadProps = '';
    for (const prop of this.selectedProps) this.spreadProps += prop + ', ';
  }

  inputModeChange(mode: 'single' | 'multi' | 'concat' | 'foreach') {
    // concat uses the same list of values as multi
    this.selectedItem.concat = mode === 'multi' || mode === 'concat';
    this.joinAsText = mode === 'concat';
    this.selectedItem.forEach = mode === 'foreach';
    this.errorMessage = '';
  }

  confirm() {
    if (this.selectedItem.forEach && !this.forEachComplete) {
      this.errorMessage = 'Select the source array and write at least one field of its elements';
      return;
    }
    if (this.encodeAll) this.selectedProp = 'encode:base64:concat:' + this.concatSeparator;
    else if (this.encodeList) this.selectedProp = 'encode:base64:' + JSON.stringify(this.selectedProps);
    // an array of arrays: one [field, field...] per element of the source array
    else if (this.selectedItem.forEach) this.selectedProp = [this.forEachExpression];
    // concat:["a","static:-","b"]: always one text, whatever the type of the field
    else if (this.joinAsText) this.selectedProp = 'concat:' + JSON.stringify(this.selectedProps);
    else if (this.selectedItem.concat || this.selectedItem.array) this.selectedProp = this.selectedProps;
    else if (this.selectedItem.static) this.selectedProp = 'static:' + this.selectedProp;
    this.ref.close([this.selectedProp, this.map]);
    this.editedValue.emit(this.selectedProp);
  }

  async ngOnInit() {
    const sourceMapOptions = [];

    for (const option in this.mapOptions) sourceMapOptions[option] = { option: this.mapOptions[option] };
  }

  encodeChange($event) {
    if ($event) {
      this.selectedItem.concat = false;
      this.selectedItem.array = false;
      this.selectedItem.forEach = false;
      this.joinAsText = false;
      this.inputMode = 'single';
    }
    this.errorMessage = '';
  }
}
