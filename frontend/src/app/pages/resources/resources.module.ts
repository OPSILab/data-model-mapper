import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';
import { Angular2SmartTableModule } from 'angular2-smart-table';
import { UiModule } from '../../ui';
import { ResourcesRoutingModule } from './resources-routing.module';
import { SchemaBuilderModule } from '../data-model-mapper/dialog-schema-builder/schema-builder.module';
import { ResourceListComponent } from './resource-list.component';
import { ResourceDetailComponent } from './resource-detail.component';
import { ResourceActionsCellComponent, ResourceUsersCellComponent, ResourceUsersComponent } from './resource-cells.component';

/** The sources and the schemas saved in the database (/pages/resources/sources, /pages/resources/schemas). */
@NgModule({
  declarations: [ResourceListComponent, ResourceDetailComponent, ResourceUsersComponent, ResourceUsersCellComponent, ResourceActionsCellComponent],
  imports: [CommonModule, FormsModule, TranslateModule.forChild({}), Angular2SmartTableModule, UiModule, ResourcesRoutingModule, SchemaBuilderModule],
})
export class ResourcesModule {}
