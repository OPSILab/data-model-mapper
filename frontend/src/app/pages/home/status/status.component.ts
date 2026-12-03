import { Component, Input, OnInit, ChangeDetectionStrategy } from '@angular/core';

@Component({
  standalone: false,
  selector: 'status',
  templateUrl: './status.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./status.component.scss'],
})
export class StatusComponent implements OnInit {
  public static Enum = {
    COMPLETED: 'Completed',
    UNDER_DEVELOMPENT: 'Under development',
  };

  completed = false;

  @Input() value: string;

  ngOnInit() {
    this.completed = this.value == 'Completed';
  }
}
