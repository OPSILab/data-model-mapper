import { NgModule } from '@angular/core';
import { UiModule } from '../../ui';
import { CommonModule } from '@angular/common';
import { DMMRoutingModule } from './dmm-routing.module';
import { TranslateModule } from '@ngx-translate/core';
import { DMMComponent } from './dmm.component';
import { DialogImportComponent } from './dialog-import/dialog-import.component';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { DMMService } from './dmm.service';
import { DialogDataMapComponent } from './dialog-dataMap/dialog-dataMap.component';
import { CreateMapComponent } from './create-map/create-map.component';
import { Angular2SmartTableModule } from 'angular2-smart-table';
import { ExportFileComponent } from './export-file/export-file.component';
import { DialogComponent } from './create-map/dialog/dialog.component';
import { DmmTestComponent } from './dmm-test.component';
import { ExportFileTestComponent } from './export-file/export-file-test.component';
import { DialogSchemaBuilderComponent } from './dialog-schema-builder/dialog-schema-builder.component';

@NgModule({
  imports: [
    UiModule,
    Angular2SmartTableModule,
    CommonModule,
    DMMRoutingModule,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule.forChild({}),
  ],
  declarations: [DialogImportComponent, DialogDataMapComponent, CreateMapComponent, ExportFileComponent, DMMComponent, DialogComponent, DmmTestComponent, ExportFileTestComponent, DialogSchemaBuilderComponent],
  // HttpClient (and the token interceptor) of the app
  providers: [DMMService],
})
export class DMMModule { }
