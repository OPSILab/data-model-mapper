import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';
import { UiModule } from '../../../ui';
import { DialogSchemaBuilderComponent } from './dialog-schema-builder.component';

/** The guided editor of a schema (a dialog that gives back the JSON Schema): in the Mapper editor and in Schemas. */
@NgModule({
  declarations: [DialogSchemaBuilderComponent],
  imports: [CommonModule, FormsModule, TranslateModule.forChild({}), UiModule],
  exports: [DialogSchemaBuilderComponent],
})
export class SchemaBuilderModule {}
