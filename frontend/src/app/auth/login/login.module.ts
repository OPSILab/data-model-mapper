import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { LoginComponent } from './login.component';
import { LoginRoutingModule } from './login-routing.module';
import { TranslateModule } from '@ngx-translate/core';
import { UiModule } from '../../ui';
import { LoginPopupComponent } from './loginPopup/loginPopup.component';

@NgModule({
  imports: [CommonModule, ReactiveFormsModule, FormsModule, LoginRoutingModule, UiModule, TranslateModule.forChild({})],
  declarations: [LoginComponent, LoginPopupComponent],
})
export class LoginModule {}
