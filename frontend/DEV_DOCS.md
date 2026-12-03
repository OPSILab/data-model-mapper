# Frontend: developer notes

- Angular 22 (NgModules, zone.js change detection), built with `ng build` (`npm run build:prod` for production).
- No UI library: the components of the GUI are in `src/app/ui` (`UiModule`): `ui-card`, `[uiButton]`, `[uiInput]`,
  `ui-select`/`ui-option`, `ui-checkbox`, `ui-tabset`/`ui-tab`, `ui-user`, `ui-icon`, `[uiSpinner]`, `[uiTooltip]`,
  `[uiContextMenu]`, the page frame (`ui-layout`, `ui-sidebar`, `ui-menu`), `UiDialogService` (dialogs: a component or
  a template, `context`, `onClose`), `UiToastService` and `ThemeService` (themes default/dmm/dark/corporate/cold).
- Look: `src/app/ui/styles` - `_themes.scss` (the variables of each theme, class `theme-<name>` on `<body>`; edit the
  `--color-*` palettes there), `_theme-rules.scss` (the look of the components, written with those variables) and
  `_components.scss` (their structure), `_smart-table.scss` (the tables). They keep the look the GUI had with
  Angular 11 and Nebular 7.
- Icons: `src/app/ui/icon/icons.ts` (Eva Icons as svg); add the ones a template needs.
- Login: Keycloak with angular-auth-oidc-client (`src/app/auth`), configured from `assets/config.json`
  (`system.auth`, `system.dmmGuiUrl`; redirect URI `{dmmGuiUrl}/login/loginPopup`; `disableAuth: "true"` = no login).
- Tests: `npm test` (vitest).
