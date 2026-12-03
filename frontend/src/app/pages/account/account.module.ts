import { NgModule } from '@angular/core';
import { UiModule } from '../../ui';
import { CommonModule } from '@angular/common';
import { AccountRoutingModule } from './account-routing.module';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import { AccountComponent } from './account.component';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { AccountService } from './account.service';
import { HttpClient } from '@angular/common/http';

@NgModule({
  imports: [
    UiModule,
    CommonModule,
    AccountRoutingModule,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule.forChild({}),
  ],
  declarations: [AccountComponent],
  providers: [AccountService],
})
export class AccountModule {}
