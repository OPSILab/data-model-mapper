/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/unbound-method */
import { Component, OnInit, TemplateRef, ViewChild, ChangeDetectorRef, ChangeDetectionStrategy } from '@angular/core';
import { AccountService } from './account.service';
import { UiDialogRef, UiDialogService, UiToastConfig, UiToastService } from '../../ui';
import { Validators, FormControl, FormGroup, ValidationErrors, FormArray, AbstractControl } from '@angular/forms';
import { FormBuilder } from '@angular/forms';
import { TranslateService } from '@ngx-translate/core';
import { Account, AccountNotificationEnum } from '../../model/account/account.model';
import { OidcUserInformationService } from '../../auth/services/oidc-user-information.service';
import { UserClaims } from '../../auth/model/oidc';
import { ConfigService } from '../../services/config.service';
import { AppConfig } from '../../model/appConfig';

@Component({
  standalone: false,
  selector: 'account-management',
  templateUrl: './account.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./account.component.scss'],
})
export class AccountComponent implements OnInit {
  selectedItem: string; // the select of the template
  accountId: string;
  account: Account;
  reportTitle: string;
  userPictureOnly = false;
  user: UserClaims;
  private config: AppConfig;
  windowRef: UiDialogRef;
  docsUrl: string;
  //user

  @ViewChild('reportProblemWindowTemplate', { static: false })
  reportProblemWindowTemplate: TemplateRef<unknown>;
  languages = [
    { key: 'IT', value: 'Italiano' },
    { key: 'EN', value: 'English' },
  ];

  private accountNotificationsEnum = AccountNotificationEnum;
  public accountNotificationsKeys: string[];

  constructor(
    private accountService: AccountService,
    private dialogService: UiDialogService,
    private formBuilder: FormBuilder,
    private windowService: UiDialogService,
    private translateService: TranslateService,
    private toastrService: UiToastService,
    private userService: OidcUserInformationService,
    private configService: ConfigService
  ) {
    this.accountNotificationsKeys = Object.keys(this.accountNotificationsEnum);
    this.reportTitle = this.translateService.instant('general.account.report_the_problem') as string;
    this.config = this.configService.config as AppConfig;

    this.docsUrl = this.config.system.docsUrl;
  }

  passwordForm = this.formBuilder.group(
    {
      newPassword: new FormControl('', [
        Validators.required,
        Validators.pattern('^(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])[a-zA-Z0-9]+$'),
        Validators.minLength(6),
      ]),
      confirmPassword: new FormControl('', [Validators.required]),
    },
    {
      validators: (control: FormGroup): ValidationErrors | null => {
        const newPassword = control.get('newPassword');
        const confirmPassword = control.get('confirmPassword');

        return newPassword.value !== confirmPassword.value ? { passwordMismatch: true } : null;
      },
    }
  );

  configurationForm = this.formBuilder.group({
    language: new FormControl(''),
    notification: this.formBuilder.array(Object.entries(this.accountNotificationsEnum).map(() => new FormControl(false))),
  });

  reportProblemForm = this.formBuilder.group({
    reportProblemText: [''],
    reportTopicText: [''],
  });

  get newPassword(): AbstractControl {
    return this.passwordForm.get('newPassword');
  }
  get confirmPassword(): AbstractControl {
    return this.passwordForm.get('confirmPassword');
  }
  get notificationFormArray(): AbstractControl {
    return this.configurationForm.controls.notification as FormArray;
  }

  async ngOnInit(): Promise<void> {
    this.user = this.userService.user;
  }

  openReportProblem = (): void => {
    this.windowRef = this.windowService.open(this.reportProblemWindowTemplate, {
      context: { text: 'some text to pass into template', title: this.reportTitle },
    });
  };

  onSubmitReportProblem = (): void => {
    const mailText =
      'mailto:' +
      this.config.system.mailTo +
      '?subject=[Data model mapper - Report problem]' +
      this.reportProblemForm.get('reportTopicText').value +
      '&body=' +
      this.reportProblemForm.get('reportProblemText').value;
    console.log(mailText);
    this.windowRef.close();
    window.location.href = mailText;
  };

  openChangePassword = (changePasswordTemplate: TemplateRef<unknown>): void => {
    this.dialogService.open(changePasswordTemplate, {
      hasScroll: false,
    });
  };

  onSubmitPassword = (dialogRef?: UiDialogRef<unknown>): void => {
    this.accountService.savePassword(this.accountId, this.passwordForm.get('newPassword').value);
    dialogRef.close();
  };

  private showToast(type: string, title: string, body: string) {
    const config = {
      status: type,
      destroyByClick: true,
      duration: 2500,
      hasIcon: true,
      position: 'bottom-right',
      preventDuplicates: false,
    } as Partial<UiToastConfig>;

    this.toastrService.show(body, title, config);
  }
}
