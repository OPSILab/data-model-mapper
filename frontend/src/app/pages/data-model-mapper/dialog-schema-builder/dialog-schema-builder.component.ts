import { Component, OnInit } from '@angular/core';
import { NbDialogRef } from '@nebular/theme';
import {
  FIELD_TYPES,
  FieldType,
  fieldsToSchema,
  KEYWORDS,
  KeywordSpec,
  newField,
  SchemaField,
  SchemaOptions,
  schemaToFields,
  setType,
  validateFields,
  FieldProblem,
} from '../schema-builder/schema-builder';

/* The guided editor of the output schema: fields added one by one, a type each, the keywords of that type, nested
 * objects and arrays; the JSON Schema 2020-12 is built as you go (schema-builder.ts) and given back on Apply.
 * The schema describes the output, so it is free: it does not come from the source.
 * Context: `schema`, the schema of the Schema step, opened to be edited (what the editor does not handle is kept).
 */
@Component({
  standalone: false,
  selector: 'ngx-dialog-schema-builder',
  templateUrl: 'dialog-schema-builder.component.html',
  styleUrls: ['dialog-schema-builder.component.scss'],
})
export class DialogSchemaBuilderComponent implements OnInit {
  schema: any; // context

  fields: SchemaField[] = [];
  options: SchemaOptions = {};
  additional = 'unset'; // root additionalProperties: unset | true | false
  types = FIELD_TYPES;
  keywords = KEYWORDS;
  open = new Set<SchemaField>();
  showJson = true;
  imported = false;

  constructor(protected ref: NbDialogRef<DialogSchemaBuilderComponent>) {}

  ngOnInit(): void {
    const parsed = schemaToFields(this.schema);
    this.fields = parsed.fields;
    this.options = parsed.options;
    this.imported = this.fields.length > 0;
    this.additional = this.options.additionalProperties === undefined ? 'unset' : String(this.options.additionalProperties);
    if (!this.fields.length) this.addField(this.fields);
  }

  fixBrokenPageBug() {
    document.getElementsByTagName('html')[0].className = '';
  }

  // ---- fields ----

  addField(list: SchemaField[]) {
    list.push(newField('string', this.freeName(list)));
  }

  private freeName(list: SchemaField[]): string {
    for (let n = list.length + 1; ; n++) if (!list.some((f) => f.name === 'field' + n)) return 'field' + n;
  }

  remove(list: SchemaField[], index: number) {
    list.splice(index, 1);
  }

  move(list: SchemaField[], index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    const [field] = list.splice(index, 1);
    list.splice(target, 0, field);
  }

  duplicate(list: SchemaField[], index: number) {
    const copy: SchemaField = JSON.parse(JSON.stringify(list[index]));
    copy.name = list[index].name + '_copy';
    list.splice(index + 1, 0, copy);
  }

  changeType(field: SchemaField, type: FieldType) {
    setType(field, type);
    if (type === 'object' && !field.fields.length) this.addField(field.fields);
  }

  toggle(field: SchemaField) {
    if (this.open.has(field)) this.open.delete(field);
    else this.open.add(field);
  }

  specs(field: SchemaField): KeywordSpec[] {
    return this.keywords[field.type] || [];
  }

  additionalOf(field: SchemaField): string {
    return field.additionalProperties === undefined ? 'unset' : String(field.additionalProperties);
  }

  setAdditional(field: SchemaField, value: string) {
    field.additionalProperties = value === 'unset' ? undefined : value === 'true';
  }

  // the keywords set, for the summary of a closed field
  summary(field: SchemaField): string {
    const parts = Object.keys(field.keywords || {})
      .filter((k) => field.keywords[k] !== undefined && field.keywords[k] !== '' && field.keywords[k] !== false)
      .map((k) => (field.keywords[k] === true ? k : k + ': ' + String(field.keywords[k]).replace(/\n/g, ', ')));
    if (field.type === 'object') parts.unshift((field.fields || []).length + ' fields');
    if (field.type === 'array' && field.items) parts.unshift('items: ' + field.items.type);
    if (field.extra) parts.push('+ ' + Object.keys(field.extra).join(', '));
    return parts.join(' · ');
  }

  // ---- result ----

  get problems(): FieldProblem[] {
    return validateFields(this.fields);
  }

  get result(): any {
    const options = { ...this.options, additionalProperties: this.additional === 'unset' ? undefined : this.additional === 'true' };
    return fieldsToSchema(this.fields, options);
  }

  cancel() {
    this.ref.close();
  }

  apply() {
    if (this.problems.length) return;
    this.ref.close(this.result);
  }
}
