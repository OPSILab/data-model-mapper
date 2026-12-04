import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { ResourceListComponent } from './resource-list.component';

const routes: Routes = [
  { path: 'sources', component: ResourceListComponent, data: { kind: 'source' } },
  { path: 'schemas', component: ResourceListComponent, data: { kind: 'schema' } },
  { path: '', redirectTo: 'sources', pathMatch: 'full' },
];

@NgModule({
  imports: [RouterModule.forChild(routes)],
  exports: [RouterModule],
})
export class ResourcesRoutingModule {}
