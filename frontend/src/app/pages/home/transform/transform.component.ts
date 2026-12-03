import { DMMComponent } from './../../data-model-mapper/dmm.component';
import { Component, OnInit, Inject, OnChanges, ChangeDetectionStrategy } from '@angular/core';
import { ThemeService, UiDialogRef, UiDialogService, UiToastService } from '../../../ui';
import * as _ from 'lodash';
import { DOCUMENT } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { ConfigService } from '../../../services/config.service';
import { AppConfig } from '../../../model/appConfig';
import { DMMService } from '../../data-model-mapper/dmm.service';
import { ErrorDialogMapperRecordService } from '../../error-dialog/error-dialog-mapperRecord.service';

@Component({
  standalone: false,
  selector: 'transform',
  //templateUrl: './transform.component.html',
  templateUrl: '../../data-model-mapper/dmm.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./transform.component.scss', "../../data-model-mapper/stepper_test.scss"],
})
export class TransformComponent extends DMMComponent implements OnInit, OnChanges {
  constructor(
    @Inject(DOCUMENT) public document: Document,
    public dialogService: UiDialogService,
    public windowService: UiDialogService,
    public errorService: ErrorDialogMapperRecordService,
    public dmmService: DMMService,
    public toastrService: UiToastService,
    public route: ActivatedRoute,
    public themeService: ThemeService,
    public configService: ConfigService,
    public ref: UiDialogRef<TransformComponent>
  ) {
    super(document, dialogService, windowService, errorService, dmmService, toastrService, route, themeService, configService);
    this.config = configService.config as AppConfig;
    this.source.emptySource = true;
  }
}
