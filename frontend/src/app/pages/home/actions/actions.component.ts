import { Component, EventEmitter, Input, OnDestroy, OnInit, Output, TemplateRef, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { UiDialogService, UiMenuItem, UiMenuService, UiToastConfig, UiToastService } from '../../../ui';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { takeUntil, filter } from 'rxjs/operators';
import { MapperRecordEntry } from '../../../model/mapperRecord/mapperRecordEntry';
import { ErrorDialogService } from '../../error-dialog/error-dialog.service';
import { DMMService } from '../../data-model-mapper/dmm.service';
import { StatusComponent } from '../status/status.component';
import { TransformComponent } from '../transform/transform.component';
import { DMMComponent } from '../../data-model-mapper/dmm.component';
import { AuthService } from '../../../auth/services/auth.service';

@Component({
  standalone: false,
  selector: 'actions',
  templateUrl: './actions.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./actions.component.scss'],
})
export class ActionsComponent implements OnInit, OnDestroy {
  @Input() value;
  @Output() updateResult = new EventEmitter<unknown>();
  @Input() editedValue;
  @Output() outValue = new EventEmitter<unknown>();
  name;
  description;
  status;
  map;
  dataModel;
  id;
  ref;
  dialogRef;
  service;
  services: any[];
  mapperRecords: MapperRecordEntry[];
  mapperRecordsTypeModel: MapperRecordEntry[] = [];

  private unsubscribe: Subject<void> = new Subject();
  actions: UiMenuItem[];

  @ViewChild('confirmDeleteDialog', { static: false }) confirmDeleteDialogTemplate: TemplateRef<unknown>;
  @ViewChild('confirmRegisterDialog', { static: false }) confirmRegisterDialog: TemplateRef<unknown>;
  @ViewChild('confirmDeRegisterDialog', { static: false }) confirmDeRegisterDialog: TemplateRef<unknown>;
  @ViewChild('edit', { static: false }) editDialog: TemplateRef<unknown>;
  @ViewChild('infoModal', { static: true }) recordInfoModalRef: TemplateRef<unknown>;
  private _id: any;

  constructor(
    private errorService: ErrorDialogService,
    private dmmService: DMMService,
    private menuService: UiMenuService,
    private modalService: UiDialogService,
    private router: Router,
    private translate: TranslateService,
    private errorDialogService: ErrorDialogService,
    private toastrService: UiToastService,
    private dialogService: UiDialogService,
    private translateService: TranslateService,
    private authService: AuthService
  ) { }

  /** a guest (login enabled, guests allowed, nobody logged in): register, deregister, delete hidden */
  guest = false;

  /** register, deregister, delete: not for a guest, not on a shared record (read only with the login enabled) */
  get locked(): boolean {
    return this.guest || this.authService.isReadOnly(this.value);
  }

  get registered(): boolean {
    return this.value.status == StatusComponent.Enum.COMPLETED ? true : false;
  }

  async ngOnInit(): Promise<void> {
    this.authService.guest$.pipe(takeUntil(this.unsubscribe)).subscribe((guest) => (this.guest = guest));
    try {
      this.name = this.value.name;
      this.description = this.value.description;
      this._id = this.value._id;
      this.map = this.value.map;
      this.dataModel = this.value.dataModel;
      this.status = this.value.status;
      if (this.ref) this.ref.close();
      this.actions = this.translatedActionLabels();
      this.menuService
        .onItemClick()
        .pipe(takeUntil(this.unsubscribe))
        .pipe(filter(({ tag }) => tag == 'service-context-menu' + this.value._id))
        .subscribe((event) => {
          switch (event.item.data) {
            case 'edit':
              this.router.navigate(['/pages/dmm-editor', { inputID: this.value._id }]);
              break;
            case 'delete':
              this.openDeleteFromRegistryDialog();
              break;
            case 'register':
              this.openRegisterDialog();
              break;
            case 'deregister':
              this.openDeRegisterDialog();
              break;
            case 'view record':
              this.router.navigate(['/pages/dmm-editor', { inputID: this.value._id, readOnly: true }]);
              break;
            case 'transform':
              this.dialogService.open(TransformComponent, {
                context: { inputID: this.value._id, dialog: true },
              });
            default:
              console.log('default');
              break;
          }
        });
    } catch (error) {
      console.error(error);
    }
  }

  edit() {
    this.router.navigate(['/pages/dmm-editor', { inputID: this.value._id }]);
  }

  transform() {
    this.dialogService.open(TransformComponent, {
      context: { inputID: this.value._id, dialog: true },
    });
  }

  showRecordInfoModal(): void {
    if (this.value) {
      this.dialogRef = this.modalService.open(this.recordInfoModalRef, {
        context: {
          modalHeader: this.value.name,
          description: this.value.description,
          id: this.value._id,
          map: this.value.map,
          dataModel: this.value.dataModel,
          status: this.value.status,
        },
        hasScroll: true,
      });
    }
  }

  cancel(): void {
    if (this.ref) this.ref.close();
    this.ref.Subscriber.closed = true;
  }

  ngOnDestroy(): void {
    if (this.ref) this.ref.closed = true;
    this.unsubscribe.next();
    this.unsubscribe.complete();
  }

  translatedActionLabels(): UiMenuItem[] {
    if (this.ref) this.ref.closed = true;
    if (this.registered)
      return [
        {
          title: this.translate.instant('general.dmm.transform') as string,
          data: 'transform',
        },
        {
          title: this.translate.instant('general.dmm.deregister') as string,
          data: 'deregister',
        },
      ];
    return [
      {
        title: this.translate.instant('general.dmm.edit') as string,
        data: 'edit',
      },
      {
        title: this.translate.instant('general.dmm.register') as string,
        data: 'register',
      },
      {
        title: this.translate.instant('general.dmm.delete') as string,
        data: 'delete',
      },
    ];
  }

  openRegisterDialog(): void {
    this.dialogService
      .open(this.confirmRegisterDialog, {
        hasScroll: false,
        context: {
          serviceName: this.value.name,
        },
      })
      .onClose.subscribe((confirm) => {
        if (confirm) void this.onRegister();
      });
  }

  openDeRegisterDialog(): void {
    this.dialogService
      .open(this.confirmDeRegisterDialog, {
        hasScroll: false,
        context: {
          serviceName: this.value.name,
        },
      })
      .onClose.subscribe((confirm) => {
        if (confirm) void this.onDeRegister();
      });
  }

  onRegister = async (): Promise<void> => {
    try {
      this.value.status = this.value.status == 'Completed' ? 'Under development' : 'Completed';
      this.value = await this.dmmService.updateMap(
        this.value._id,
        this.name,
        this.value.status,
        this.description,
        this.value.map,
        this.value.dataModel,
        this.value.sourceDataType,
        this.value.config,
        this.value.sourceDataURL,
        this.value.dataModelURL,
        this.value.dataModelID,
        this.value.sourceData,
        this.value.sourceDataID,
        this.value.minioObjName,
        this.value.bucket,
        this.value.etag,
        this.value.path
      );
      this.showToast('primary', this.translate.instant('general.dmm.record_registered_message', { recordName: this.value.name }), '');
      this.updateResult.emit(this.value);
    } catch (error) {
      this.errorDialogService.openErrorDialog(error);
    }
  };

  onDeRegister = async (): Promise<void> => {
    try {
      this.value.status = this.value.status == 'Completed' ? 'Under development' : 'Completed';
      this.value = await this.dmmService.updateMap(
        this.value._id,
        this.name,
        this.value.status,
        this.description,
        this.value.map,
        this.value.dataModel,
        this.value.sourceDataType,
        this.value.config,
        this.value.sourceDataURL,
        this.value.dataModelURL,
        this.value.dataModelID,
        this.value.sourceData,
        this.value.sourceDataID,
        this.value.minioObjName,
        this.value.bucket,
        this.value.etag,
        this.value.path
      );
      this.showToast('primary', this.translate.instant('general.dmm.record_deregistered_message', { recordName: this.value.name }), '');
      this.updateResult.emit(this.value);
    } catch (error) {
      this.errorDialogService.openErrorDialog(error);
    }
  };

  openDeleteFromRegistryDialog(): void {
    const ref = this.dialogService.open(this.confirmDeleteDialogTemplate, {
      context: {
        serviceName: this.value.name,
        callback: async () => {
          try {
            await this.dmmService.deleteMap(this.value._id);
            this.showToast('primary', this.translateService.instant('general.dmm.record_deleted_message', { recordName: this.value.name }), '');
            ref.close();
            this.updateResult.emit(this.value._id);
          } catch (error) {
            this.errorDialogService.openErrorDialog(error);
          }
        },
      },
    });
  }

  private showToast(type: string, title: string, body: string) {
    const config = {
      status: type,
      destroyByClick: true,
      duration: 2500,
      hasIcon: true,
      position: 'bottom-right',
      preventDuplicates: true,
    } as Partial<UiToastConfig>;

    this.toastrService.show(body, title, config);
  }
}
