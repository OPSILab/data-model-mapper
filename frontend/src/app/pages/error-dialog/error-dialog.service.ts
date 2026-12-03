import { Injectable } from '@angular/core';
import { ErrorDialogComponent } from './error-dialog.component';
import { UiDialogService } from '../../ui';

@Injectable()
export class ErrorDialogService {
  constructor(private modalService: UiDialogService) {}

  openErrorDialog(error): void {
    console.log(error);
    this.modalService.open(ErrorDialogComponent, {
      context: {
        error: error,
      },
      hasScroll: false,
      closeOnBackdropClick: false,
      closeOnEsc: false,
    });
  }
}
