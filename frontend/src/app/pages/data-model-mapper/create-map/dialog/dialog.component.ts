import { Component, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { UiDialogRef, UiDialogService } from '../../../../ui';
import { CreateMapComponent } from '../create-map.component';
import { ErrorDialogMapperRecordService } from '../../../error-dialog/error-dialog-mapperRecord.service';

@Component({
  standalone: false,
  selector: 'dialog',
  templateUrl: './dialog.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./dialog.component.scss'],
})
export class DialogComponent implements OnInit {
  message;
  constructor(
    protected ref: UiDialogRef<DialogComponent>,
    private errorService: ErrorDialogMapperRecordService,
    protected dialogService: UiDialogService
  ) {}
  confirm() {
    this.ref.close(true);
  }

  test() {
    this.dialogService.open(DialogComponent);
  }

  error() {
    this.errorService.openErrorDialog({ error: 'example' });
  }

  cancel() {
    this.ref.close(false);
  }

  ngOnInit(): void {}
}
