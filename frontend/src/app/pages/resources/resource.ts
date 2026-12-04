import { isExcelBase64 } from '../shared/excel-file';

/* The sources and the schemas saved in the database, with the mapper records that use them. */
export type ResourceKind = 'source' | 'schema';
export type ResourceFormat = 'json' | 'csv' | 'excel' | 'schema';

export interface ResourceUser {
  id: string;
  name: string;
  /** the mapper record that created it (mapRef) */
  creator: boolean;
}

export interface Resource {
  kind: ResourceKind;
  record: any;
  id: string;
  name: string;
  format: ResourceFormat;
  /** the size of its content, in bytes (of the text / JSON / file) */
  size: number;
  /** the mapper records using it (their sourceDataID / dataModelID) */
  users: ResourceUser[];
  /** the mapper record that created it (mapRef), when it still exists */
  creator?: { id: string; name: string };
}


export function sourceFormat(record: any): ResourceFormat {
  if (record?.sourceCSV !== undefined && record?.sourceCSV !== null) return isExcelBase64(record.sourceCSV) ? 'excel' : 'csv';
  if (typeof record?.source === 'string') return isExcelBase64(record.source) ? 'excel' : 'csv';
  return 'json';
}

export function contentSize(record: any, kind: ResourceKind): number {
  const content = kind === 'schema' ? record?.dataModel : record?.sourceCSV ?? record?.source;
  if (content === undefined || content === null) return 0;
  if (typeof content === 'string') return isExcelBase64(content) ? Math.floor((content.replace(/^data:[^,]*;base64,/, '').length * 3) / 4) : new Blob([content]).size;
  try {
    return new Blob([JSON.stringify(content)]).size;
  } catch {
    return 0;
  }
}

export function toResource(kind: ResourceKind, record: any, maps: any[]): Resource {
  const id = String(record?._id ?? '');
  const field = kind === 'schema' ? 'dataModelID' : 'sourceDataID';
  const creatorMap = maps.find((map) => String(map?._id) === String(record?.mapRef));
  const users = maps
    .filter((map) => map && String(map[field] ?? '') === id)
    .map((map) => ({ id: String(map._id), name: map.name, creator: String(map._id) === String(record?.mapRef) }))
    .sort((a, b) => Number(b.creator) - Number(a.creator) || (a.name || '').localeCompare(b.name || ''));
  return {
    kind,
    record,
    id,
    name: record?.name || id,
    format: kind === 'schema' ? 'schema' : sourceFormat(record),
    size: contentSize(record, kind),
    users,
    creator: creatorMap ? { id: String(creatorMap._id), name: creatorMap.name } : undefined,
  };
}

export function formatSize(bytes: number): string {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, exponent)).toFixed(exponent ? 1 : 0)} ${units[exponent]}`;
}
