import { Component, OnInit } from '@angular/core';
import { NbDialogRef } from '@nebular/theme';

@Component({
  standalone: false,
  selector: 'export-file',
  templateUrl: './export-file.component.html',
  styleUrls: ['./export-file.component.css'],
})
export class ExportFileComponent implements OnInit {
  name;
  mapperRecordId;
  mode;

  constructor(protected ref: NbDialogRef<ExportFileComponent>) {}

  ngOnInit(): void {}

  fixBrokenPageBug() {
    document.getElementsByTagName('html')[0].className = '';
  }

  save() {
    this.ref.close(this.mode);
  }

  close() {
    this.ref.close();
  }
}
