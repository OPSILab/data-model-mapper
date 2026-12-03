import { Component, Input, OnInit, TemplateRef, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { DMMService } from '../../data-model-mapper/dmm.service';
import { UiDialogService } from '../../../ui';
import { TranslateService } from '@ngx-translate/core';
import { ErrorDialogService } from '../../error-dialog/error-dialog.service';

@Component({
  standalone: false,
  selector: 'details',
  templateUrl: './details.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./details.component.scss'],
})
export class DetailsComponent implements OnInit {
  @Input() value;

  @ViewChild('availableRecordInfoModal', { static: true }) recordInfoModalRef: TemplateRef<unknown>;

  public settings: Record<string, unknown>;
  private date: Date;
  private message: string;
  dialogRef;

  constructor(
    private errorDialogService: ErrorDialogService,
    private translate: TranslateService,
    private modalService: UiDialogService,
    private translateService: TranslateService,
    private availableRecordsService: DMMService,
    private dialogService: UiDialogService
  ) {}

  async ngOnInit(): Promise<void> {}

  async showRecordInfoModal(): Promise<void> {
    this.dialogRef = this.modalService.open(this.recordInfoModalRef, {
      context: {
        modalHeader: this.value.name,
        description: this.value.description,
        recordId: this.value.recordId,
        serviceId: this.value.serviceId,
        status: this.value.status,
        recordUrl: this.value.url,
      },
      hasScroll: true,
    });
  }
}
