import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { Resource, ResourceUser } from './resource';

/* The cells of the table of sources / schemas (angular2-smart-table custom renderers): set by componentInitFunction. */

/** The mapper records using it: links to them in the editor. */
@Component({
  standalone: false,
  selector: 'resource-users-cell',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <resource-users [users]="users" (open)="open && open($event)"></resource-users>
  `,
})
export class ResourceUsersCellComponent {
  users: ResourceUser[] = [];
  open: (user: ResourceUser) => void;
}

/** Details / edit and delete. */
@Component({
  standalone: false,
  selector: 'resource-actions-cell',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <button uiButton ghost status="primary" (click)="view && view(resource)" [uiTooltip]="'general.resources.details' | translate">
      <ui-icon icon="eye-outline"></ui-icon>
    </button>
    <button *ngIf="!readOnly" uiButton ghost status="danger" (click)="remove && remove(resource)" [disabled]="resource?.users?.length"
      [uiTooltip]="(resource?.users?.length ? 'general.resources.delete_blocked' : 'general.resources.delete') | translate">
      <ui-icon icon="trash"></ui-icon>
    </button>
  `,
})
export class ResourceActionsCellComponent {
  resource: Resource;
  /** a guest: no delete */
  readOnly = false;
  view: (resource: Resource) => void;
  remove: (resource: Resource) => void;

}

/** The chips of the mapper records using a source / schema (the one that created it first, in bold). */
@Component({
  standalone: false,
  selector: 'resource-users',
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @for (user of users; track user.id) {
      <button type="button" class="dmm-chip" [class.dmm-chip-owner]="user.creator" (click)="open.emit(user)"
        [title]="(user.creator ? 'general.resources.open_creator' : 'general.resources.open_mapper') | translate: { name: user.name }">
        <ui-icon icon="external-link-outline"></ui-icon>{{ user.name }}
      </button>
    } @empty {
      <span class="text-hint">{{ 'general.resources.unused' | translate }}</span>
    }
  `,
})
export class ResourceUsersComponent {
  @Input() users: ResourceUser[] = [];
  @Output() open = new EventEmitter<ResourceUser>();
}
