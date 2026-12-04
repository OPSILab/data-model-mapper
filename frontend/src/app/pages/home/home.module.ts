import { NgModule } from '@angular/core';
import { UiModule } from '../../ui';
import { CommonModule } from '@angular/common';
import { HomeRoutingModule } from './home-routing.module';
import { Angular2SmartTableModule } from 'angular2-smart-table';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';
import { ActionsComponent } from './actions/actions.component';
import { DetailsComponent } from './details/details.component';
import { StatusComponent } from './status/status.component';
import { TransformComponent } from './transform/transform.component';
import { ImportComponent } from './import/import.component';
import { TestDmmEditorComponent } from './testDmmEditor/testDmmEditor.component';
import { HomeComponent } from './home.component';

@NgModule({
  declarations: [HomeComponent, ActionsComponent, DetailsComponent, StatusComponent, TransformComponent, ImportComponent, TestDmmEditorComponent],
  imports: [
    UiModule,
    CommonModule,
    HomeRoutingModule,
    Angular2SmartTableModule,
    TranslateModule.forChild({}),
    FormsModule,
    ReactiveFormsModule,
  ],
})
export class HomeModule {}
