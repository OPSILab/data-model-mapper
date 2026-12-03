import { Injectable } from '@angular/core';
import { ErrorDialogMapperRecordComponent } from './error-dialog-mapperRecord.component';
import { UiDialogService } from '../../ui';

@Injectable()
export class ErrorDialogMapperRecordService {
  constructor(private modalService: UiDialogService) {}

  openErrorDialog(error: unknown): void {
    this.modalService
      .open(ErrorDialogMapperRecordComponent, {
        context: {
          error: error,
        },
        hasScroll: false,
        closeOnBackdropClick: false,
        closeOnEsc: false,
      })
      .onClose.subscribe(() => {
        document.getElementsByTagName('html')[0].className = '';
      });
  }
}
