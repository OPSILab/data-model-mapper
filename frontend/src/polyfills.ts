// some CommonJS dependencies (jsoneditor) still look for `global`
if (typeof (window as any).global === 'undefined') {
  (window as any).global = window;
}

import 'zone.js';

if (typeof SVGElement.prototype.contains === 'undefined') {
  SVGElement.prototype.contains = HTMLDivElement.prototype.contains;
}
