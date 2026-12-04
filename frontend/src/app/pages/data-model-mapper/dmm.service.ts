import { Injectable } from '@angular/core';
import { ConfigService } from '../../services/config.service';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { AppConfig } from '../../model/appConfig';
import { MapperRecordEntry } from '../../model/mapperRecord/mapperRecordEntry';
const urlencode = (value: string) => encodeURIComponent(value);

export interface ExcelPreview {
  sheets: string[];
  sheet: string;
  columns: string[];
  rows: any[];
  total: number;
}
const multiPartOptions = {
  headers: new HttpHeaders({
    'Content-Type': 'multipart/form-data',
  }),
};

@Injectable({
  providedIn: 'root',
})
export class DMMService {
  private config: AppConfig;
  buckets = '';

  constructor(configService: ConfigService, private http: HttpClient) {
    this.config = configService.config as AppConfig;
    for (const bucket of this.config.data_model_mapper.minioBuckets) this.buckets = this.buckets.concat('&bucketName=' + bucket);
  }

  getSchemas(): any {
    return this.http.get<any[]>(this.config.data_model_mapper.default_mapper_base_url + '/dataModels').toPromise();
  }

  getMaps(): any {
    return this.http.get<any[]>(this.config.data_model_mapper.default_mapper_base_url + '/maps').toPromise();
  }

  getToken(): any {
    return this.http.get<any[]>(this.config.data_model_mapper.default_mapper_base_url + '/bearer').toPromise();
  }

  getSources(): any {
    return this.http.get<any[]>(this.config.data_model_mapper.default_mapper_base_url + '/sources?format=json' + this.buckets).toPromise();
  }

  getDBSources(): any {
    return this.http.get<any[]>(this.config.data_model_mapper.default_mapper_base_url + '/sources/db').toPromise();
  }

  /*
  getMinioSources(): any {
    return this.http.get<any[]>(this.config.data_model_mapper.default_mapper_base_url + "/minio/getObjects?format=json" + this.buckets).toPromise();
  }

  getMinioBucketsList(): any {
    return this.http.get<any[]>(this.config.data_model_mapper.default_mapper_base_url + "/getBuckets").toPromise();
  }

  getMinioSourcesList(bucketName): any {
    return this.http.get<any[]>(this.config.data_model_mapper.default_mapper_base_url + "/minio/listObjects/" + urlencode(bucketName)).toPromise();

  }*/

  getMinioObject(bucketName: string, objectName: string) {
    return this.http
      .get<any[]>(
        this.config.data_model_mapper.default_mapper_base_url + '/minio/getObject' + '/' + urlencode(bucketName) + '/' + urlencode(objectName)
      )
      .toPromise();
  }

  getConfig(): any {
    return this.http.get<any[]>(this.config.data_model_mapper.default_mapper_base_url + '/config').toPromise();
  }

  getBackupConfig(): any {
    return this.http.get<any[]>('assets/transformConfig.json').toPromise();
  }

  getSource(id, name, mapRef): any {
    return this.http
      .get<any>(
        this.config.data_model_mapper.default_mapper_base_url +
        '/source?' +
        (id ? 'id=' + urlencode(id) : name ? 'name=' + urlencode(name) : mapRef ? 'mapRef=' + urlencode(mapRef) : '')
      )
      .toPromise();
  }

  getMap(id): any {
    return this.http.get<any>(this.config.data_model_mapper.default_mapper_base_url + '/map?id=' + urlencode(id)).toPromise();
  }

  getSchema(id, name, mapRef): any {
    return this.http
      .get<any>(
        this.config.data_model_mapper.default_mapper_base_url +
        '/dataModel?' +
        (id ? 'id=' + urlencode(id) : name ? 'name=' + urlencode(name) : mapRef ? 'mapRef=' + urlencode(mapRef) : '')
      )
      .toPromise();
  }

  deleteMap(id: any) {
    return this.http.delete<any[]>(this.config.data_model_mapper.default_mapper_base_url + '/map?id=' + urlencode(id)).toPromise();
  }

  // a source / schema by its _id (a standalone one too): its content and name, its mapper records unchanged
  updateSourceById(id: string, name: string, source: any): Promise<any> {
    return this.http
      .put<any>(this.config.data_model_mapper.default_mapper_base_url + '/source', this.formDataBuilder({ _id: id, name, source }))
      .toPromise();
  }

  updateSchemaById(id: string, name: string, schema: any): Promise<any> {
    if (schema?.$id) schema.$id = undefined;
    return this.http
      .put<any>(this.config.data_model_mapper.default_mapper_base_url + '/dataModel', this.formDataBuilder({ _id: id, name, dataModel: schema }))
      .toPromise();
  }

  /* A mapper record uses this source / schema (standalone, or of another mapper record) in place of what it used, which
   * is released: it passes to another mapper record that uses it, or stays as a standalone one. */
  useSource(mapRef: string, sourceDataID: string): Promise<any> {
    return this.http
      .put<any>(this.config.data_model_mapper.default_mapper_base_url + '/map/source', this.formDataBuilder({ mapRef, sourceDataID }))
      .toPromise();
  }

  useSchema(mapRef: string, dataModelID: string): Promise<any> {
    return this.http
      .put<any>(this.config.data_model_mapper.default_mapper_base_url + '/map/dataModel', this.formDataBuilder({ mapRef, dataModelID }))
      .toPromise();
  }

  /* A source / schema of the user shared with the other users (read only for them), or not any more: refused (400)
   * while mapper records of other users use it. */
  shareSource(id: string, shared: boolean): Promise<any> {
    return this.http
      .put<any>(this.config.data_model_mapper.default_mapper_base_url + '/source/share', this.formDataBuilder({ _id: id, shared }))
      .toPromise();
  }

  shareSchema(id: string, shared: boolean): Promise<any> {
    return this.http
      .put<any>(this.config.data_model_mapper.default_mapper_base_url + '/dataModel/share', this.formDataBuilder({ _id: id, shared }))
      .toPromise();
  }

  // a source / schema is deleted only when no mapper record uses it (400 with their names otherwise)
  deleteSource(id: string) {
    return this.http.delete<any>(this.config.data_model_mapper.default_mapper_base_url + '/source?id=' + urlencode(id)).toPromise();
  }

  deleteSchema(id: string) {
    return this.http.delete<any>(this.config.data_model_mapper.default_mapper_base_url + '/dataModel?id=' + urlencode(id)).toPromise();
  }

  /* An Excel source (.xlsx, .xls): its sheets, the columns and the first rows of one sheet, read by the mapper. The file
   * as base64 (sourceData), an url (sourceDataURL) or a source saved in the database (sourceDataID). */
  excelPreview(body: { sourceData?: string; sourceDataURL?: string; sourceDataID?: string; sheet?: string; rows?: number }): Promise<ExcelPreview> {
    return this.http
      .post<ExcelPreview>(this.config.data_model_mapper.default_mapper_base_url + '/excel/preview', this.formDataBuilder(body))
      .toPromise();
  }

  refParse(schema) {
    console.log('wait backend');
    if (Array.isArray(schema)) schema = schema[0];
    return this.http.post<any>(this.config.data_model_mapper.default_mapper_base_url + '/dereferenceSchema', schema).toPromise();
  }

  cleanSchema(schema) {
    console.log('wait backend');
    if (Array.isArray(schema)) schema = schema[0];
    return this.http.post<any>(this.config.data_model_mapper.default_mapper_base_url + '/cleanSchema', schema).toPromise();
  }

  downloadGeoJson(properties) {
    console.log('wait backend');
    return this.http.post<any>(this.config.data_model_mapper.default_mapper_base_url + '/buildGeojson', properties).toPromise();
  }

  getRemoteSource(url, type) {
    return type == 'csv'
      ? this.http
        .get<any>(url, { responseType: 'text' as 'json' })
        .toPromise()
      : this.http.get<any>(url).toPromise();
  }

  saveMap(
    id,
    name,
    status,
    description,
    map,
    schema,
    sourceDataType,
    config,
    sourceDataURL,
    dataModelURL,
    dataModelID,
    sourceData,
    sourceDataID,
    minioObjName,
    bucket,
    etag,
    path
  ): any {
    if (schema?.$id) schema.$id = undefined;
    return this.http
      .post<any[]>(
        this.config.data_model_mapper.default_mapper_base_url + '/map/register',
        this.formDataBuilder({
          id,
          name,
          status: status,
          description: description,
          map: map,
          dataModel: schema ? (schema[0] ? schema[0] : schema) : schema,
          sourceDataType: sourceDataType,
          config: config,
          sourceDataURL,
          sourceDataID,
          dataModelURL,
          path,
          dataModelID,
          sourceData,
          sourceDataMinio: {
            name: minioObjName,
            bucket,
            etag,
          },
        })
      )
      .toPromise();
  }

  formDataBuilder(body) {
    const file = JSON.stringify(body);
    const formData = new FormData();
    formData.append('file', file);
    return formData;
  }

  saveSchema(name, mapRef, status, description, schema): any {
    if (schema?.$id) schema.$id = undefined;

    return this.http
      .post<any[]>(
        this.config.data_model_mapper.default_mapper_base_url + '/dataModel',
        this.formDataBuilder({
          mapRef,
          name,
          status: status,
          description: description,
          dataModel: schema ? (schema[0] ? schema[0] : schema) : schema,
        })
      )
      .toPromise();
  }

  updateSource(name, mapRef, status: any, description: any, sourceData: any, minioObjName, bucket, etag, path) {
    return this.http
      .put<any[]>(
        this.config.data_model_mapper.default_mapper_base_url + '/source',
        this.formDataBuilder({
          mapRef,
          name,
          sourceDataMinio: {
            name: minioObjName,
            bucket,
            etag,
          },
          status: status,
          description: description,
          path,
          source: sourceData,
        })
      )
      .toPromise();
  }
  saveSource(name, mapRef, status: any, description: any, sourceData: any, minioObjName, bucket, etag, path) {
    return this.http
      .post<any[]>(
        this.config.data_model_mapper.default_mapper_base_url + '/source',
        this.formDataBuilder({
          name,
          sourceDataMinio: {
            name: minioObjName,
            bucket,
            etag,
          },
          status: status,
          path,
          description: description,
          source: sourceData,
          mapRef,
        })
      )
      .toPromise();
  }

  updateMap(
    id,
    name,
    status,
    description,
    map,
    schema,
    sourceDataType,
    config,
    sourceDataURL,
    dataModelURL,
    dataModelID,
    sourceData,
    sourceDataID,
    minioObjName,
    bucket,
    etag,
    path
  ): any {
    if (schema?.$id) schema.$id = undefined;

    if (Array.isArray(schema)) schema = schema[0];

    return this.http
      .put<any[]>(
        this.config.data_model_mapper.default_mapper_base_url + '/map',
        this.formDataBuilder({
          id,
          name,
          status,
          description,
          map: map,
          dataModel: schema,
          sourceDataType,
          config,
          sourceDataURL,
          dataModelURL,
          dataModelID,
          sourceDataID,
          path,
          sourceData,
          sourceDataMinio: {
            name: minioObjName,
            bucket,
            etag,
          },
        })
      )
      .toPromise();
  }

  updateSchema(name, mapRef, status, description, schema): any {
    if (schema?.$id) schema.$id = undefined;

    return this.http
      .put<any[]>(
        this.config.data_model_mapper.default_mapper_base_url + '/dataModel',
        this.formDataBuilder({
          name,
          status: status,
          description: description,
          dataModel: schema ? (schema[0] ? schema[0] : schema) : schema,
          mapRef,
        })
      )
      .toPromise();
  }

  delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // decodeOptions: for the SDMX sources (sdmx-xml, sdmx-csv, sdmx-tsv), { decodeFrom: sourceDataType }
  async transform(sourceDataType: string, minioObjName, bucket, etag, source, mapData, dataModel, config, streamMode, decodeOptions?): Promise<any[]> {
    if (dataModel && dataModel[0] && !dataModel.properties && !dataModel.allOf)
      //TODO dataModel must not be an array. Once you are sure of that, remove this
      dataModel = dataModel[0]; //TODO dataModel must not be an array. Once you are sure of that, remove this
    if (dataModel?.$id) dataModel.$id = undefined;


    return this.http
      .post<any[]>(
        this.config.data_model_mapper.default_mapper_url + (streamMode ? "?streamMode=true" : ""),
        this.formDataBuilder({
          sourceDataType,
          sourceDataMinio: {
            name: minioObjName,
            bucket: bucket,
            etag: etag,
          },
          sourceData: source.url ? undefined : source,
          sourceDataURL: source.url ? source.url : undefined,
          mapData,
          dataModel,
          config,
          decodeOptions,
        })
      )
      .toPromise();

  }

  /* The first rows of an SDMX source (sdmx-xml, sdmx-csv, sdmx-tsv by URL), as the mapper decodes them (obs, obsHR,
   * dimensions, value, region...): POST /parse in streamMode, the first part read with GET /output, then the session
   * is stopped (GET /feedback?stop=true) instead of decoding the whole dataset. The source of the map preview and the
   * fields of the map modal. */
  async previewSdmx(url: string, sourceDataType: string, settings: any, max = 20, timeoutMs = 180000): Promise<any[]> {
    const base = this.config.data_model_mapper.default_mapper_base_url;
    const started: any = await this.http
      .post<any>(
        base + '/parse?streamMode=true',
        this.formDataBuilder({
          sourceDataType,
          sourceDataURL: url,
          decodeOptions: { decodeFrom: sourceDataType },
          // parse, not map (newSdmxDecode false); one part, then it waits for the feedback that never comes; no writers
          config: { ...(settings || {}), newSdmxDecode: false, waitForFeedback: true, deleteAckedParts: false, mappingReport: true, writers: [] },
        })
      )
      .toPromise();
    const id = started?.id;
    if (!id) throw new Error('The mapper did not start the session: ' + JSON.stringify(started));
    const firstPart = () => this.http.get<any>(base + '/output?id=' + urlencode(id) + '&index=0').toPromise();
    const deadline = Date.now() + timeoutMs;
    try {
      while (Date.now() < deadline) {
        const part = await firstPart();
        if (Array.isArray(part) && part.length) return part.slice(0, max);
        const state = await this.http.get<any>(base + '/reportSync?id=' + urlencode(id)).toPromise();
        if (state?.completed) {
          if (state.status === 'error') throw new Error(state.error || 'The mapper could not read the source');
          const last = await firstPart(); // written between the two calls
          return Array.isArray(last) ? last.slice(0, max) : [];
        }
        await this.delay(500);
      }
      throw new Error('No rows from the source after ' + timeoutMs / 1000 + ' s');
    } finally {
      this.http.get(base + '/feedback?id=' + urlencode(id) + '&stop=true').toPromise().catch(() => undefined);
    }
  }



  async alternateVersion(sourceDataType: string, minioObjName, bucket, etag, source, mapData, dataModel, config): Promise<any[]>{
    let res
    let token
    try {
      token = await this.getToken()
    }
    catch (error) {
      console.error(error)
      token = error.error.text;
    }
    fetch(
      this.config.data_model_mapper.default_mapper_url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}` // Aggiungi il JWT manualmente
      },
      body: this.formDataBuilder({
        sourceDataType,
        sourceDataMinio: {
          name: minioObjName,
          bucket: bucket,
          etag: etag,
        }
      })
    }
    ).then(async (response) => {
      const reader = response.body?.getReader();
      const decoder = new TextDecoder('utf-8');

      let result = '';
      while (true) {
        const { done, value } = await reader?.read()!;
        if (done) break;
        result += decoder.decode(value);
        console.log('Chunk ricevuto:', decoder.decode(value));
      }
      console.log('Risposta completa:', result);
      res = result
    }).catch(err => console.error('Errore:', err));
    while (!res)
      await this.delay(10)
    return res//.toPromise()
  }
}
