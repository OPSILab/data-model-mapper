import { NgModule } from '@angular/core';
import { UiModule } from '../ui';

import { ThemeModule } from '../@theme/theme.module';
import { PagesComponent } from './pages.component';
import { PagesRoutingModule } from './pages-routing.module';
import { TranslateModule } from '@ngx-translate/core';
import { Angular2SmartTableModule } from 'angular2-smart-table';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { DMMComponent } from './data-model-mapper/dmm.component';

@NgModule({
  imports: [
    UiModule,
    PagesRoutingModule,
    ThemeModule,
    CommonModule,
    Angular2SmartTableModule,
    TranslateModule.forChild({}),
    FormsModule,
    ReactiveFormsModule,
  ],
  declarations: [PagesComponent],
  providers: [],
})
export class PagesModule { }
