import { NgModule } from '@angular/core';
import { UiModule } from '../../ui';
import { CommonModule } from '@angular/common';
import { LandingComponent } from './landing.component';
import { LandingRoutingModule } from './landing-routing.module';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';
import { Angular2SmartTableModule } from 'angular2-smart-table';
import { ThemeModule } from '../../@theme/theme.module';
import { HomeRoutingModule } from '../home/home-routing.module';
import { PagesRoutingModule } from '../pages-routing.module';



@NgModule({
  declarations: [
    LandingComponent
  ],
  imports: [
    UiModule,
    CommonModule,
    LandingRoutingModule,
    ThemeModule,
    CommonModule,
    Angular2SmartTableModule,
    TranslateModule.forChild({}),
    FormsModule,
    ReactiveFormsModule,
  ]
})
export class LandingModule { }
