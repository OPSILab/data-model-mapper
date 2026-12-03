import { Component, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { UiDialogRef } from '../../../ui';

@Component({
  standalone: false,
  selector: 'export-file',
  templateUrl: './export-file.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./export-file.component.css'],
})
export class ExportFileComponent implements OnInit {
  name;
  mapperRecordId;
  mode;

  constructor(protected ref: UiDialogRef<ExportFileComponent>) {}

  ngOnInit(): void {}


  save() {
    this.ref.close(this.mode);
  }

  close() {
    this.ref.close();
  }
}
