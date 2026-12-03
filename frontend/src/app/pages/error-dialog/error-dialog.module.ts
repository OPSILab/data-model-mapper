import { NgModule } from '@angular/core';
import { UiModule } from '../../ui';
import { ErrorDialogComponent } from './error-dialog.component';
import { ErrorDialogService } from './error-dialog.service';
import { CommonModule, Location } from '@angular/common';
import { TranslateModule } from '@ngx-translate/core';
import { ErrorDialogMapperRecordComponent } from './error-dialog-mapperRecord.component';
import { ErrorDialogMapperRecordService } from './error-dialog-mapperRecord.service';

@NgModule({
  imports: [
    UiModule,
    TranslateModule.forChild({}),
    CommonModule,
  ],
  declarations: [ErrorDialogComponent, ErrorDialogMapperRecordComponent],
  exports: [ErrorDialogComponent, ErrorDialogMapperRecordComponent],
  providers: [ErrorDialogService, ErrorDialogMapperRecordService, Location],
})
export class ErrorDialogModule {}
