import { NgModule } from '@angular/core';
import { UiModule } from '../ui';

import { ThemeModule } from '../@theme/theme.module';
import { PagesComponent } from './pages.component';
import { PagesRoutingModule } from './pages-routing.module';
import { TranslateModule } from '@ngx-translate/core';
import { HomeComponent } from './home/home.component';
import { Angular2SmartTableModule } from 'angular2-smart-table';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { HomeRoutingModule } from './home/home-routing.module';
import { DMMComponent } from './data-model-mapper/dmm.component';

@NgModule({
  imports: [
    UiModule,
    PagesRoutingModule,
    ThemeModule,
    CommonModule,
    HomeRoutingModule,
    Angular2SmartTableModule,
    TranslateModule.forChild({}),
    FormsModule,
    ReactiveFormsModule,
  ],
  declarations: [PagesComponent, HomeComponent],
  providers: [],
})
export class PagesModule { }
