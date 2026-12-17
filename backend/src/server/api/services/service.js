const fs = require('fs');
const configGlobal = require('../../../../config')
const Source = require("../models/source.js")
const Map = require("../models/map.js")
const DataModel = require("../models/dataModel.js")
const log = require('../../../utils/logger')//.app(module);
const Log = require('../models/log')
const { Logger } = log
const logger = require('percocologger')
const axios = require('axios')
const RefParser = require('json-schema-ref-parser');
const { convertGeoJSON, isMinioWriterActive } = require("../../../utils/common.js")
const minioWriter = isMinioWriterActive() ? require('../../../writers/minioWriter') : null
const common = require('../../../utils/common');
const { finish, lock } = common
const cliGl = require('../../../cli/setup');
const decodeHandler = require('../../../decodeHandler');
const Output = require('../models/output.js')
const utils = require('../../../utils/utils.js');
const Session = require("../models/session.js")
const mongoose = require("mongoose")
const downloader = require('../../../utils/downloader.js')
const excel = require('../../../utils/decoders/excel.js')
process.shared = { Map }

if (!configGlobal.idVersion)
  configGlobal.idVersion = 2

if (common.isMinioWriterActive())
  if (configGlobal.minioWriter.subscribe.all)
    minioWriter.listBuckets().then((buckets) => {
      let a = 0
      for (let bucket of buckets) {
        logger.debug(bucket.name)
        minioWriter.getNotifications(bucket.name)
        logger.debug((a++) + " " + buckets.length)
      }
    })
  else for (let bucket of configGlobal.minioWriter.subscribe.buckets)
    minioWriter.getNotifications(bucket)

const waiting = async (flag) => {
  while (process.dataModelMapper[flag])
    await process.dataModelMapper.sleep(100, "Waiting " + flag)
}

function cleanUrlForCache(url) {
  for (let i = 0; i < url.length; i++) {
    const char = url[i];
    if (char === "/")
      url = url.substring(0, i) + "_slash_" + url.substring(i + 1);
    else if (char === ":")
      url = url.substring(0, i) + "_colon_" + url.substring(i + 1);
    else if (char === "?")
      url = url.substring(0, i) + "_question_" + url.substring(i + 1);
    else if (char === "&")
      url = url.substring(0, i) + "_amp_" + url.substring(i + 1);
    else if (char === "=")
      url = url.substring(0, i) + "_eq_" + url.substring(i + 1);
  }
  return url;
}

function recoverUrlFromCleaned(cleaned) {
  return cleaned
    .replace(/_slash_/g, "/")
    .replace(/_colon_/g, ":")
    .replace(/_question_/g, "?")
    .replace(/_amp_/g, "&")
    .replace(/_eq_/g, "=");
}

module.exports = {

  minioObj: undefined,

  bucketName: undefined,

  error: null,

  NGSI_entity: undefined,

  async getOutput(id, lastId, index) {
    logger.debug("Getting output for id ", id, " after lastId ", lastId, " index ", index)
    const collectedOutput = Output(id)
    //return collectedOutput.find().skip(configGlobal.batch * index).limit(1000)
    if (!lastId || lastId === "undefined")
      return await collectedOutput.find({})
        .sort({ _id: 1 })
        .limit(configGlobal.batch)//.map(s => s.toObject())
    return await collectedOutput.find({ _id: { $gt: lastId } })
      .sort({ _id: 1 })
      .limit(configGlobal.batch)//.map(s => s.toObject())
  },

  async getSession(id) {
    logger.debug("Getting session for id ", id)
    // The guard lived only in the controller: reaching this without an id makes the filter
    // collapse to {} and returns EVERY session. Sessions have no `user` field, so there is no
    // scoping to fall back on. Use getSessions() to list them deliberately.
    if (!id || id === "undefined") throw { code: 400, message: "BAD REQUEST.\nid is required" }
    return await Session.find({ sessionId: id })
  },


  getFilename(id) {

    for (let i = 0; i < id.length; i++) {
      if (id[i] == '/') {
        id = id.substring(i + 1, id.length)
        return this.getFilename(id);
      }
      else if (id[i] == '.') {
        id = id.substring(0, i)
        return id;
      }
    }
    return id;
  },

  buildGeoJson: common.buildGeoJson,

  async minioCreateBucket(bucketName) {
    let createdResult = await minioWriter.creteBucket(bucketName, configGlobal.minioWriter.location)
    logger.debug("created result:\t" + createdResult)
    return createdResult
  },

  async minioGetBuckets() {
    return await minioWriter.listBuckets()
  },

  async minioSubscribe(bucketName) {
    minioWriter.setNotifications(bucketName)
    minioWriter.subscribe(bucketName)
    minioWriter.getNotifications(bucketName)
    return 'subscribed'
  },

  async minioInsertObject(bucketName, objectName, object, scope) {
    if (scope == "shared")
      objectName = bucketName.toUpperCase() + " SHARED Data/" + objectName.split("/").pop() // objectName.split("/").splice(1).join("/")
    else if (scope == "public") {
      bucketName = "public-data"
      objectName = objectName.split("/").pop()
    }
    return await minioWriter.stringUpload(bucketName, objectName, object)
  },

  // For the GUI: the sheets, the columns and the first rows of an Excel source (base64, url or a source saved in the
  // database). The sheet chosen goes in the map as "_sheet_name_from_excel".
  async excelPreview(sourceData, sourceDataURL, sourceDataID, sheet, rows) {
    let data = sourceData
    if (!data && sourceDataID) {
      const source = mongoose.Types.ObjectId.isValid(sourceDataID) && await Source.findOne({ _id: sourceDataID })
      if (!source)
        throw { code: 404, message: "No source found" }
      data = source.sourceCSV || source.source
    }
    if (!data && sourceDataURL)
      data = (await downloader(sourceDataURL)).data
    if (!data)
      throw { code: 400, message: "BAD REQUEST.\nsourceData (base64), sourceDataURL or sourceDataID is required" }
    const limit = Number(rows)
    return excel.preview(data, sheet, Number.isInteger(limit) && limit >= 0 ? Math.min(limit, 1000) : 20)
  },

  async minioGetObject(bucketName, objectName, format) {
    return await minioWriter.getObject(bucketName, objectName, format)
  },

  async minioListObjects(bucketName) {
    return await minioWriter.listObjects(bucketName)
  },

  orionConfigInDisabled(key) {
    return (key == "enableProxy" || key == "proxy")
  },

  getConfig() {

    //console.log(config.backup)

    let responseConfig = JSON.parse(JSON.stringify(configGlobal))
    let configCopy = JSON.parse(JSON.stringify(responseConfig))

    //configCopy.orionUrl = JSON.parse(JSON.stringify(responseConfig.orionWriter.orionUrl))
    configCopy.orionWriter.proxy =
      configCopy.orionWriter.enableProxy =
      configCopy.mongo =
      configCopy.host =
      configCopy.externalPort =
      configCopy.writers =
      configCopy.minioWriter =
      configCopy.authConfig =
      configCopy.fileWriter =
      configCopy.debugger =
      configCopy.group =
      configCopy.regexClean =
      configCopy.mapPath =
      configCopy.sourceDataPath =
      configCopy.modelSchemaFolder =
      configCopy.httpPort =
      configCopy.logLevel =
      configCopy.validCount =
      configCopy.unvalidCount =
      configCopy.orionWrittenCount =
      configCopy.orionUnWrittenCount =
      configCopy.orionSkippedCount =
      configCopy.fileWrittenCount =
      configCopy.fileUnWrittenCount =
      configCopy.rowNumber =
      configCopy.updateMode =
      configCopy.fiwareService =
      configCopy.fiwareServicePath =
      configCopy.orionAuthHeaderName =
      configCopy.orionAuthToken =
      configCopy.outFilePath =
      configCopy.mode =
      configCopy.NODE_ENV =
      configCopy.LOG =
      configCopy.MODE =
      configCopy.SUPPRESS_NO_CONFIG_WARNING =
      configCopy.logSaveInterval =
      configCopy.env = undefined
    //logger.debug(configCopy)
    return configCopy
  },

  /*
  resetConfig: async (request, response, next) => {

      await waiting("resetConfig")
      lock("resetConfig")
      if (config.backup) {
          logger.info("There is a backup config", config.backup)
          for (let configKey in config.backup)
              config[configKey] = config.backup[configKey]
          config.orionUrl = undefined
          config.backup = undefined
          config.orionWriter.details = undefined
          config.EPSG_code = undefined
      }
      next()
  },
  */

  async mapData(source, map, decodeOptions, dataModel, configIn, res, id) {

    logger.debug({ source, map, dataModel, configIn })
    const cli = require('../../../cli/setup');

    //this.restoreDefaultConfs()

    //common.schema = undefined
    let schema, NGSI_entity, minioObj
    let config = JSON.parse(JSON.stringify(configGlobal))

    // the user of the request (config.group, set by auth: "shared" without login or for a guest): the mapper records,
    // sources and data models read here are his or shared ones (by id they were read whoever owned them)
    const reader = (configIn?.group || "shared") + "/"
    if (map?.id || map?.description) {

      if (map.description)
        map = await this.findReadable(Map, { description: map.description }, reader)
      else if (config.idVersion == 1 || configIn.idVersion == 1)
        // Fall back to the name when no record carries that custom id, instead of
        // failing outright with "No map found".
        map = await this.findReadable(Map, { id: map.id }, reader)
          || await this.findReadable(Map, { name: map.id }, reader)
      else if (mongoose.Types.ObjectId.isValid(map.id))
        map = await this.findReadable(Map, { _id: map.id }, reader)
      else
        // A mapID (or adapterID, which utils.js maps onto mapID) is not an ObjectId here.
        // Passing it as _id would make Mongo raise "CastError: Cast to ObjectId failed
        // for value ... at path _id for model map".
        // The "id" String field is the legacy identifier, so it comes first; the name is
        // only a courtesy fallback.
        // TODO the cleaner route is for legacy callers (adapterID / mapperRecordID) to
        // carry idVersion == 1, which selects the "id" lookup explicitly.
        map = await this.findReadable(Map, { id: map.id }, reader)
          || await this.findReadable(Map, { name: map.id }, reader)

      if (!map)
        throw { error: "No map found" }
      //logger.trace(map)

      if (!map.dataModel?.$schema && map.dataModel?.schema)
        map.dataModel.$schema = map.dataModel.schema
      if (!map.dataModel?.$id && map.dataModel?.id)
        map.dataModel.$id = map.dataModel.id

      if (dataModel)
        dataModel.schema_id =
          //dataModel.data.$id || 
          config.modelSchemaFolder + '/DataModelTemp.json'

      if (!(source.data || source.name || source.id || source.url)) {
        if (map.sourceDataIn && !source.name) source.name = map.sourceDataIn
        if (map.sourceData && !source.data) source.data = map.sourceData
        if (map.sourceDataID && !source.id) source.id = map.sourceDataID
        if (map.sourceDataURL && !source.url) source.url = map.sourceDataURL
      }
      if (!(dataModel.name || dataModel.data || dataModel.id || dataModel.url)) {
        if (map.dataModelIn && !dataModel.name) dataModel.name = map.dataModelIn
        if (map.dataModel && !dataModel.data) dataModel.data = map.dataModel
        if (map.dataModelID && !dataModel.id) dataModel.id = map.dataModelID
        if (map.dataModelURL && !dataModel.url) dataModel.url = map.dataModelURL
      }
      if (map.sourceDataType && !source.type) source.type = map.sourceDataType
      logger.debug(configIn)
      if (map.config && !configIn) configIn = map.config

      logger.debug({ dataModel })

      map = [map.map, "mapData"] //TODO change this array form if possible
    }

    if (
      (
        !source.name
        &&
        (
          !source.type
          ||
          (
            !source.data && !source.url && !source.id && !source.minioObjName
          )
        )
      )
      ||
      (
        (!map && !decodeOptions)
        ||
        (
          !dataModel.id && !dataModel.data && !dataModel.name && !dataModel.url && !config.noSchema && !configIn.noSchema
        )
      )
    ) {

      logger.debug({
        sourceName: source.name,
        sourceType: source.type,
        sourceData: source.data,
        sourceUrl: source.url,
        sourceId: source.id,
        sourceMinioObjName: source.minioObjName,
        map,
        dataModelId: dataModel.id,
        dataModelData: dataModel.data,
        dataModelName: dataModel.name,
        dataModelUrl: dataModel.url,
        configNoSchema: config.noSchema,
        configInNoSchema: configIn.noSchema
      })

      throw {
        message: "Missing fields",
        source,
        map,
        dataModel
      }
    }

    /*if (!Array.isArray(source.data) && (source.type == "json" || source.type == ".json" || source.type == "JSON" || source.type == ".JSON") && (!source.path || source.path == ".root$$$"))
      source.data = [source.data]*/

    /*
    if (config.backup) {
        for (let configKey in config.backup)
            config[configKey] = config.backup[configKey]
        config.backup = undefined
    }*/

    if (configIn) {

      /*
      for (let key in config) {
          if (!config.backup)
              config.backup = {}
          if (key != "backup") {
              if (Array.isArray(config[key]) || typeof config[key] == "object")
                  config.backup[key] = JSON.parse(JSON.stringify(config[key]))
              else
                  config.backup[key] = config[key]
          }
      }*/

      for (let configKey in configIn) { //TODO merge this with mergeConfig and use only mergeConfig
        if (configKey == "orionWriter") {
          for (let orionConfigKey in configIn[configKey])
            if (!this.orionConfigInDisabled(orionConfigKey))
              config[configKey][orionConfigKey] = configIn[configKey][orionConfigKey]
        }
        else if (configKey == "orionUrl")
          config.orionWriter.orionUrl = configIn.orionUrl
        else if (configIn[configKey] != "undefined" && configIn[configKey] != undefined)
          config[configKey] = configIn[configKey]
      }
    }

    logger.debug(config.orionWriter.orionUrl)
    logger.debug("config.EPSG_code : ", config.EPSG_code)

    config.delimiter = configIn ? configIn.delimiter : config.delimiter || ','
    if (config.NGSI_entity != undefined) NGSI_entity = config.NGSI_entity

    if (source.id && !source.data) {
      //try { 
      // his or a shared one (see the map above)
      const sourceReader = (configIn?.group || "shared") + "/"
      if (!mongoose.Types.ObjectId.isValid(source.id))
        source.data = await this.findReadable(Source, { name: source.id }, sourceReader)
      else
        source.data = await this.findReadable(Source, { _id: source.id }, sourceReader)
      if (!source.data)
        throw { error: "No source found" }
      //}
      //catch (error) {
      //    logger.error(error)
      //    process.res.sendStatus(404)
      //}
      // the name of the saved source, for the ids built without entitySourceId (utils.createSynchId)
      if (config.idSourceName === undefined && source.data.name)
        config.idSourceName = source.data.name
      source.data = source.data.source || source.data.sourceCSV
    }
    // otherwise the file, URL or Minio object it comes from; inline data have no name (the id is <time>-<row>)
    if (config.idSourceName === undefined)
      config.idSourceName = utils.sourceNameForId(source.name) ?? utils.sourceNameForId(source.url) ?? utils.sourceNameForId(source.minioObjName)

    //logger.trace(source)

    if (!source.name && !source.url && !source.id && source.minioObjName && (!source.data || source.data && !source.data[0] && (source.path == "root" || source.path == ".root$$$" || source.path == ".root")) && common.isMinioWriterActive()) {
      // if (!source.name && source.minioObjName && (!source.data || source.data && !source.data[0])) {
      logger.debug("picking from minio", { source })
      //try { 
      source.data = await this.minioGetObject(source.minioBucketName, source.minioObjName, source.type)
      //}
      //catch (error) {
      //    logger.error(error)
      //    throw error
      //    process.res.sendStatus(404)
      //}
    }
    logger.debug({ dataModel })

    if (dataModel.id && !dataModel.data) {
      logger.debug({ dataModel })
      //try { 
      // his or a shared one (see the map above)
      if (!mongoose.Types.ObjectId.isValid(dataModel.id))
        dataModel.data = await this.findReadable(DataModel, { name: dataModel.id }, (configIn?.group || "shared") + "/")
      else
        dataModel.data = await this.findReadable(DataModel, { _id: dataModel.id }, (configIn?.group || "shared") + "/")
      if (!dataModel.data)
        throw { error: "No schema found" }
      //}
      //}
      //catch (error) {
      //    logger.error(error)
      //    process.res.sendStatus(404)
      //}
      dataModel.data = dataModel.data.dataModel
      dataModel.schema_id =
        //dataModel.data.$id || 
        config.modelSchemaFolder + '/DataModelTemp.json'
    }
    logger.debug({ dataModel })
    //let sourceFileTemp2 = false
    if ((!source.data || source.data && !source.data[0]) && source.url) {
      if (!fs.existsSync("./cachedData"))
        fs.mkdirSync("./cachedData", { recursive: true });
      if (fs.existsSync(`./cachedData/${cleanUrlForCache(source.url)}`) && excel.isExcelType(source.type))
        // Excel: the bytes of the file (read as text they were corrupted)
        source.download = { data: fs.readFileSync(`./cachedData/${cleanUrlForCache(source.url)}`) }
      else if (fs.existsSync(`./cachedData/${cleanUrlForCache(source.url)}`)) {
        const cached = fs.readFileSync(`./cachedData/${cleanUrlForCache(source.url)}`, "utf8");
        let parsed
        try {
          parsed = JSON.parse(cached)
        }
        catch (e) {
          logger.warn("cached data could not be parsed")
          logger.warn(e.message)
        }
        source.download = { data: parsed || cached }
      }
      else {
        source.download = await downloader(source.url)
        if (config.debug.sdmxCache || config.debug.cacheDownloadedData)
          fs.writeFileSync(`./cachedData/${cleanUrlForCache(source.url)}`, source.download.data, "utf8");
      }
      source.data = source.download.data
      delete source.download.headers
      delete source.download.request

      if (decodeOptions)
        decodeOptions.fromUrl = source.url

      /*if (decodeOptions?.decodeFrom == "sdmx-xml" && config.decode.eurostatSdmxAdditionalOptions) {
        let additionalOptions = {
          datastructure: "https://ec.europa.eu/eurostat/api/dissemination/sdmx/2.1/dataflow/ESTAT/NAMA_10R_3GDP/1.0?detail=referencepartial&references=descendants",
          dataset: "https://ec.europa.eu/eurostat/api/dissemination/sdmx/2.1/data/NAMA_10R_3GDP",
          base: "https://ec.europa.eu/eurostat/api/dissemination/sdmx/2.1"
        }
        decodeOptions = { ...decodeOptions, ...additionalOptions }
      }*/

      /*
      fs.writeFile(config.sourceDataPath + 'sourceFileTemp2.' + source.type, source.type == "csv" ? source.data : JSON.stringify(source.data), function (err) {
          if (err) throw err;
          logger.debug('File sourceData temp is created successfully.');
      })*/
      //sourceFileTemp2 = true
    }

    if (!Array.isArray(source.data) && (source.type == "json" || source.type == ".json" || source.type == "JSON" || source.type == ".JSON") && (!source.path || source.path == ".root$$$")) {
      logger.debug("Wrapped source data in array")
      source.data = [source.data];
    }

    let EPSG_code = config.EPSG_code
    if (config.onlyEPSG4326 && EPSG_code != 4326 && (EPSG_code < 0 || EPSG_code > 0 || EPSG_code == 0))
      for (let i in source.data) {
        logger.debug(i, " / ", source.data.length)
        source.data[i].geometry.coordinates = await common.transformCoordinates(EPSG_code, 4326, source.data[i].geometry.coordinates, config.mapTilerKey)//await convertGeoJSON(source.data[i], EPSG_code)
      }
    config.EPSG_code = undefined

    // (an Excel file has no path: its rows come from the sheet named in the map)
    if (source.data && source.path && source.path != ".root$$$" && !excel.isExcelType(source.type))
      source.data = source.data[source.path]

    /*logger.debug(config.rowStart, " ", config.rowEnd)

    if (config.rowStart && Array.isArray(source.data))
        source.data = config.rowEnd < source.data.length ?
            source.data.slice(config.rowStart - 1, config.rowEnd) :
            source.data.slice(config.rowStart - 1)*/

    //if (config.rowStart){
    //    source.data = source.data.splice(config.rowStart)
    //}

    let sourceTempId, schemaTempId
    logger.debug("{ source }")

    // (not for Excel: the parser reads the bytes in source.data, a temporary file of them would be a JSON of a Buffer)
    if (source.data && !decodeOptions && !config.dontWriteTempFiles && !excel.isExcelType(source.type)) {
      let sourceDataTempWriting = {}
      sourceTempId = common.createRandId() //common.createRandId() + source.type
      fs.writeFile(config.sourceDataPath + 'sourceFileTemp' + sourceTempId + "." + source.type, source.type == "csv" ? source.data : typeof source.data === "object" || Array.isArray(source.data) ? JSON.stringify(source.data) : source.data, function (err) {
        //fs.writeFile(config.sourceDataPath + sourceTempId, source.type == "csv" ? source.data : JSON.stringify(source.data), function (err) {
        if (err) throw err;
        logger.debug('File sourceData temp is created successfully.');
        sourceDataTempWriting.value = 'File sourceData temp is created successfully.'
      })
      await finish(sourceDataTempWriting)
    }
    logger.debug({ dataModel })

    if (dataModel.url) {
      dataModel.download = await axios.get(dataModel.url)
      dataModel.data = dataModel.download.data
    }

    logger.debug({ dataModel })
    if (dataModel.data) {
      let dataModelTempWriting = {}
      this.dataModelDeClean(dataModel.data)

      schema = JSON.parse(JSON.stringify(dataModel.data))
      schemaTempId = common.createRandId()
      fs.writeFile(
        //dataModel.schema_id || 
        //"dataModels/DataModelTemp.json", JSON.stringify(dataModel.data), function (err) {
        "dataModels/DataModelTemp" + schemaTempId + ".json", JSON.stringify(dataModel.data), function (err) {
          if (err) throw err;
          logger.debug('File dataModel temp is created successfully.');
          dataModelTempWriting.value = 'File dataModel temp is created successfully.'
        })
      await finish(dataModelTempWriting)
      dataModel.schema_id = "dataModels/DataModelTemp" + schemaTempId + ".json"
    }

    if (configIn.noSchema || (configIn.noSchema == undefined) && config.noSchema) {
      logger.info("No schema mode")
      // The schema of no schema mode: every key of the map, written in a temporary file that the map points to.
      // schemaTempId was set only when a schema came with the request: without one the file was
      // "DataModelTempundefined.json" and the map kept its targetDataModel ("DataModelTemp", always sent by the GUI),
      // a schema that does not exist: 400 "Incorrect target Data Model name".
      if (!schemaTempId)
        schemaTempId = common.createRandId()
      schema = {
        "$schema": "http://json-schema.org/schema#",
        "$id": "dataModels/DataModelTemp.json",
        "title": "DataModelTemp",
        "description": "Bike Hire Docking Station",
        "type": "object", "properties": {}
      }
      for (let key in map[0])
        // (the sheet of an Excel source is not a field)
        if (key != "targetDataModel" && key != excel.SHEET_KEY)
          schema.properties[key] = {
            type: "object"
          }
      let dataModelTempWriting = {}
      fs.writeFile(
        //dataModel.schema_id || 
        //"dataModels/DataModelTemp.json", JSON.stringify(schema), function (err) {
        "dataModels/DataModelTemp" + schemaTempId + ".json", JSON.stringify(schema), function (err) {
          if (err) throw err;
          logger.debug('File dataModel temp is created successfully.');
          dataModelTempWriting.value = 'File dataModel temp is created successfully.'
        })
      await finish(dataModelTempWriting)
      dataModel.schema_id = "dataModels/DataModelTemp" + schemaTempId + ".json"
      if (Array.isArray(map) && map[0])
        map[0].targetDataModel = "DataModelTemp" + schemaTempId
    }

    if (common.isMinioWriterActive())
      minioObj = { name: source.minioObjName, bucket: source.minioBucketName }

    if (!res.dmm)
      res.dmm = {}

    res.dmm = {
      ...res.dmm,
      sourceTempName: config.sourceDataPath + 'sourceFileTemp' + sourceTempId + "." + source.type,
      schemaTempName: "dataModels/DataModelTemp" + schemaTempId + ".json"
    }

    if (Array.isArray(map) && dataModel.data) {
      logger.debug(map[0].targetDataModel)
      map[0].targetDataModel = "DataModelTemp" + schemaTempId
    }

    res.dmm.source = source
    if (map)
      res.dmm.mapData = map[0]
    res.dmm.schema = schema

    logger.debug({ dataModel })
    logger.debug(dataModel.name ? dataModel.name : dataModel.schema_id ? this.getFilename(dataModel.schema_id) : "DataModelTemp" + schemaTempId)
    logger.debug(source.name, sourceTempId)

    if (id && decodeOptions)
      decodeOptions.id = id

    try {
      if (decodeOptions && !config.newSdmxDecode) {
        logger.debug("Decode options provided, using decodeOptions mapping")
        logger.debug(decodeOptions)
        logger.debug(map)
        // as process.js does for the other paths: counters reset and exposed to GET /reportSync
        Object.assign(config, { validCount: 0, unvalidCount: 0, orionWrittenCount: 0, orionUnWrittenCount: 0, orionSkippedCount: 0, fileWrittenCount: 0, fileUnWrittenCount: 0, rowNumber: 0 })
        res.dmm.config = config
        res.dmm.outputFile = await decodeHandler.handleDecode(source, map, dataModel, schema, NGSI_entity, minioObj, config, res, decodeOptions, id)
        await utils.printFinalReportAndSendResponse(logger, null, config, res)//TODO test this
        //res.dmm.outputFile = res.dmm.outputFile[0]
        //res.dmm.deleteSession()
      }
      else
        await cli(
          //source.name ? config.sourceDataPath + source.name : config.sourceDataPath + sourceFileTemp2 ? 'sourceFileTemp2.' + source.type : 'sourceFileTemp.' + source.type,
          source.data ? null : source.name ? config.sourceDataPath + source.name : config.sourceDataPath + 'sourceFileTemp' + sourceTempId + "." + source.type,
          map,
          dataModel.name ? dataModel.name : dataModel.schema_id ? this.getFilename(dataModel.schema_id) : "DataModelTemp" + schemaTempId,
          schema, NGSI_entity, minioObj, config, res, decodeOptions,
          source.data,
          source.type
        );
    }
    catch (error) {
      logger.error(error)
      try {
        fs.unlinkSync(res.dmm.schemaTempName, (err) => {
          if (err) {
            logger.error(
              `Errore durante l'eliminazione del file ${res.dmm.schemaTempName}:`,
              err
            );
          } else {
            logger.info(`File ${res.dmm.schemaTempName} eliminato.`);
          }
        })
      } catch (error) {
        logger.error(`Errore durante l'eliminazione del file ${res.dmm.schemaTempName}:`);
        logger.error(error)
      }
      try {
        fs.unlinkSync(res.dmm.sourceTempName, (err) => {
          if (err) {
            logger.error(
              `Errore durante l'eliminazione del file ${res.dmm.sourceTempName}:`,
              err
            );
          } else {
            logger.info(`File ${res.dmm.sourceTempName} eliminato.`);
          }
        })
      }
      catch (error) {
        logger.error(`Errore durante l'eliminazione del file ${res.dmm.sourceTempName}:`);
        logger.error(error)
      }
      res.dmm.deleteSession(error) // deleteSession adds the "error" prefix of the message itself
      process.dataModelMapper.map = undefined
      process.dataModelMapper.resetConfig = undefined
      //throw error
    }
  },

  async parseData(source, map, decodeOptions, dataModel, configIn, res, id) {

    logger.debug({ source, map, dataModel, configIn })
   
    let config = JSON.parse(JSON.stringify(configGlobal))

    if (
      (
        !source.name
        &&
        (
          !source.type
          ||
          (
            !source.data && !source.url && !source.id && !source.minioObjName
          )
        )
      )
    ) {

      logger.debug({
        sourceName: source.name,
        sourceType: source.type,
        sourceData: source.data,
        sourceUrl: source.url,
        sourceId: source.id,
        sourceMinioObjName: source.minioObjName,
        map,
        dataModelId: dataModel.id,
        dataModelData: dataModel.data,
        dataModelName: dataModel.name,
        dataModelUrl: dataModel.url,
        configNoSchema: config.noSchema,
        configInNoSchema: configIn.noSchema
      })

      throw {
        message: "Missing fields",
        source,
        map,
        dataModel
      }
    }

    if (configIn) {

      for (let configKey in configIn) { //TODO merge this with mergeConfig and use only mergeConfig
        if (configKey == "orionWriter") {
          for (let orionConfigKey in configIn[configKey])
            if (!this.orionConfigInDisabled(orionConfigKey))
              config[configKey][orionConfigKey] = configIn[configKey][orionConfigKey]
        }
        else if (configKey == "orionUrl")
          config.orionWriter.orionUrl = configIn.orionUrl
        else if (configIn[configKey] != "undefined" && configIn[configKey] != undefined)
          config[configKey] = configIn[configKey]
      }
    }

    if (source.id && !source.data) {
      //try { 
      // his or a shared one (see the map above)
      const sourceReader = (configIn?.group || "shared") + "/"
      if (!mongoose.Types.ObjectId.isValid(source.id))
        source.data = await this.findReadable(Source, { name: source.id }, sourceReader)
      else
        source.data = await this.findReadable(Source, { _id: source.id }, sourceReader)
      if (!source.data)
        throw { error: "No source found" }
      source.data = source.data.source || source.data.sourceCSV
    }

    if (!source.name && !source.url && !source.id && source.minioObjName && (!source.data || source.data && !source.data[0] && (source.path == "root" || source.path == ".root$$$" || source.path == ".root")) && common.isMinioWriterActive()) {
      logger.debug("picking from minio", { source })
      source.data = await this.minioGetObject(source.minioBucketName, source.minioObjName, source.type)
    }
    if ((!source.data || source.data && !source.data[0]) && source.url) {
      if (!fs.existsSync("./cachedData"))
        fs.mkdirSync("./cachedData", { recursive: true });
      if (fs.existsSync(`./cachedData/${cleanUrlForCache(source.url)}`) && excel.isExcelType(source.type))
        // Excel: the bytes of the file (read as text they were corrupted)
        source.download = { data: fs.readFileSync(`./cachedData/${cleanUrlForCache(source.url)}`) }
      else if (fs.existsSync(`./cachedData/${cleanUrlForCache(source.url)}`)) {
        const cached = fs.readFileSync(`./cachedData/${cleanUrlForCache(source.url)}`, "utf8");
        let parsed
        try {
          parsed = JSON.parse(cached)
        }
        catch (e) {
          logger.warn("cached data could not be parsed")
          logger.warn(e.message)
        }
        source.download = { data: parsed || cached }
      }
      else {
        source.download = await downloader(source.url)
        if (config.debug.sdmxCache || config.debug.cacheDownloadedData)
          fs.writeFileSync(`./cachedData/${cleanUrlForCache(source.url)}`, source.download.data, "utf8");
      }
      source.data = source.download.data
      delete source.download.headers
      delete source.download.request

      if (decodeOptions)
        decodeOptions.fromUrl = source.url
    }

    if (!Array.isArray(source.data) && (source.type == "json" || source.type == ".json" || source.type == "JSON" || source.type == ".JSON") && (!source.path || source.path == ".root$$$")) {
      logger.debug("Wrapped source data in array")
      source.data = [source.data];
    }

    // (an Excel file has no path: its rows come from the sheet named in the map)
    if (source.data && source.path && source.path != ".root$$$" && !excel.isExcelType(source.type))
      source.data = source.data[source.path]

    let sourceTempId, schemaTempId
    logger.debug("{ source }")

    // (not for Excel: the parser reads the bytes in source.data, a temporary file of them would be a JSON of a Buffer)
    if (source.data && !decodeOptions && !config.dontWriteTempFiles && !excel.isExcelType(source.type)) {
      let sourceDataTempWriting = {}
      sourceTempId = common.createRandId() //common.createRandId() + source.type
      fs.writeFile(config.sourceDataPath + 'sourceFileTemp' + sourceTempId + "." + source.type, source.type == "csv" ? source.data : typeof source.data === "object" || Array.isArray(source.data) ? JSON.stringify(source.data) : source.data, function (err) {
        //fs.writeFile(config.sourceDataPath + sourceTempId, source.type == "csv" ? source.data : JSON.stringify(source.data), function (err) {
        if (err) throw err;
        logger.debug('File sourceData temp is created successfully.');
        sourceDataTempWriting.value = 'File sourceData temp is created successfully.'
      })
      await finish(sourceDataTempWriting)
    }

    if (!res.dmm)
      res.dmm = {}

    res.dmm = {
      ...res.dmm,
      sourceTempName: config.sourceDataPath + 'sourceFileTemp' + sourceTempId + "." + source.type,
      schemaTempName: "dataModels/DataModelTemp" + schemaTempId + ".json"
    }

    if (Array.isArray(map) && dataModel.data) {
      logger.debug(map[0].targetDataModel)
      map[0].targetDataModel = "DataModelTemp" + schemaTempId
    }

    res.dmm.source = source
    logger.debug(source.name, sourceTempId)

    if (id && decodeOptions)
      decodeOptions.id = id

    try {
      if (decodeOptions) {
        logger.debug("Decode options provided, using decodeOptions mapping")
        logger.debug(decodeOptions)
        logger.debug(map)
        // as process.js does for the other paths: counters reset and exposed to GET /reportSync
        Object.assign(config, { validCount: 0, unvalidCount: 0, orionWrittenCount: 0, orionUnWrittenCount: 0, orionSkippedCount: 0, fileWrittenCount: 0, fileUnWrittenCount: 0, rowNumber: 0 })
        res.dmm.config = config
        res.dmm.outputFile = await decodeHandler.handleDecode(source, map, dataModel, {}, false, {}, config, res, decodeOptions, id)
        await utils.printFinalReportAndSendResponse(logger, null, config, res)//TODO test this
      }
      else 
        throw {error : "No parsing"}
    }
    catch (error) {
      logger.error(error)
      try {
        fs.unlinkSync(res.dmm.schemaTempName, (err) => {
          if (err) {
            logger.error(
              `Errore durante l'eliminazione del file ${res.dmm.schemaTempName}:`,
              err
            );
          } else {
            logger.info(`File ${res.dmm.schemaTempName} eliminato.`);
          }
        })
      } catch (error) {
        logger.error(`Errore durante l'eliminazione del file ${res.dmm.schemaTempName}:`);
        logger.error(error)
      }
      try {
        fs.unlinkSync(res.dmm.sourceTempName, (err) => {
          if (err) {
            logger.error(
              `Errore durante l'eliminazione del file ${res.dmm.sourceTempName}:`,
              err
            );
          } else {
            logger.info(`File ${res.dmm.sourceTempName} eliminato.`);
          }
        })
      }
      catch (error) {
        logger.error(`Errore durante l'eliminazione del file ${res.dmm.sourceTempName}:`);
        logger.error(error)
      }
      res.dmm.deleteSession(error) // deleteSession adds the "error" prefix of the message itself
      process.dataModelMapper.map = undefined
      process.dataModelMapper.resetConfig = undefined
      //throw error
    }
  },

  getVersion() {
    return fs.readFileSync("/app/date.txt", 'utf8');
  },

  async getMinioObjectsFromBucket(bucket, prefix, format, sources) {//, postMessage) {
    let minioObjectList = await minioWriter.listObjects(bucket, undefined, undefined)//, postMessage)
    //sources.push(...minioObjectList)
    logger.debug(minioObjectList)
    for (let obj of minioObjectList) {
      logger.debug("obj.name.toLowerCase().includes ", prefix, " ", obj.name.toLowerCase().includes(prefix))
      logger.debug("!obj.name.toLowerCase().split(", prefix, ")[0]", !obj.name.toLowerCase().split(prefix)[0])
      if (obj.name.toLowerCase().includes(prefix.toLowerCase()) && !obj.name.toLowerCase().split(prefix.toLowerCase())[0])
        try {
          sources.push({ etag: obj.etag, from: "minio", bucket, name: obj.name, source: (await this.minioGetObject(bucket, obj.name, format)) })//, postMessage)) })
        }
        catch (error) {
          logger.error(error)
        }
      else
        logger.debug("Skipping " + obj.name)
    }
  },

  async getAllSources(bucketName, prefix, format) {//, postMessage) {

    logger.debug("Get all sources from DB and Minio")
    let sources = this.withOwn(await Source.find(this.readable(prefix)), prefix)

    if (common.isMinioWriterActive())
      try {
        logger.debug(bucketName, prefix, format)
        await this.getMinioObjects(bucketName, prefix, format, sources)
      }
      catch (error) {
        logger.error("Unable to connect to minio")//TODO inform frontend of this
      }
    return sources
  },

  async getSourcesFromDB(prefix) {
    return this.withOwn(await Source.find(this.readable(prefix)), prefix)
  },

  async getMinioObjects(bucketName, prefix, format, sources) {
    if (!bucketName || Array.isArray(bucketName)) {
      let buckets = Array.isArray(bucketName) ? bucketName : await minioWriter.listBuckets()
      logger.debug(JSON.stringify(buckets))
      let totalBuckets = buckets.length
      let index = 0
      for (let bucket of buckets) {
        await this.getMinioObjectsFromBucket(bucket.name || bucket, prefix, format, sources)// postMessage)
        logger.debug((index++) + " - " + totalBuckets)
      }
    }
    else
      await this.getMinioObjectsFromBucket(bucketName, prefix, format, sources)
    return sources
  },

  /* What a user reads: his records and the shared ones (user "shared": those of the login disabled, the ones a guest
   * sees). He modifies and deletes only his own (403 for a shared one: he can save a copy of his own). */
  // (and the sources / data models a user shares with the others, sharedWithUsers: read only for them, guests too)
  readable(prefix) {
    const user = prefix?.split("/")[0] || "shared"
    return { $or: [{ user: { $in: [user, "shared"] } }, { sharedWithUsers: true }] }
  },

  /** The record of the user, else the shared one (the own first when both have that name). */
  async findReadable(Model, filter, prefix) {
    const user = prefix?.split("/")[0] || "shared"
    return await Model.findOne({ ...filter, user })
      || (user != "shared" ? await Model.findOne({ ...filter, user: "shared" }) : null)
      || await Model.findOne({ ...filter, sharedWithUsers: true })
  },

  /** The records with own: true for those of the user (he modifies them), false for the shared ones (read only). */
  withOwn(records, prefix) {
    const user = prefix?.split("/")[0] || "shared"
    return records.map(record => ({ ...(record.toObject ? record.toObject() : record), own: record.user == user }))
  },

  /* A source / data model of the user shared with the other users (sharedWithUsers): they see it and use it in their
   * mapper records, read only. Not shared any more: only if no mapper record of another user uses it. */
  async shareRecord(Model, field, what, id, shared, prefix) {
    const user = prefix?.split("/")[0] || "shared"
    if (!id || !mongoose.Types.ObjectId.isValid(id)) throw { code: 400, message: "BAD REQUEST.\n_id is required" }
    if (user == "shared") throw { code: 403, message: "FORBIDDEN.\nonly a user logged in shares his records" }
    const record = await Model.findOne({ _id: id, user })
    if (!record) {
      await this.forbidShared(Model, { _id: id }, prefix)
      throw { code: 404, message: "NOT FOUND" }
    }
    if (!shared) {
      const others = await Map.find({ [field]: id.toString(), user: { $ne: user } }, { name: 1, user: 1 })
      if (others.length)
        throw { code: 400, message: `BAD REQUEST.\nthe ${what} is used by mapper records of other users (${others.map(map => '"' + map.name + '"').join(", ")}): it stays shared` }
    }
    record.sharedWithUsers = !!shared
    await record.save()
    return this.withOwn([record], prefix)[0]
  },

  /** A record not of the user but shared: 403, read only (a 404 would say it does not exist). */
  async forbidShared(Model, filter, prefix) {
    const user = prefix?.split("/")[0] || "shared"
    if ((user != "shared" && await Model.exists({ ...filter, user: "shared" })) || await Model.exists({ ...filter, sharedWithUsers: true, user: { $ne: user } }))
      throw { code: 403, message: "FORBIDDEN.\nshared records are read only: save a copy of your own" }
  },

  async getMaps(prefix) {
    return this.withOwn(await Map.find(this.readable(prefix)), prefix)
  },

  async getDataModels(prefix) {
    return this.withOwn(await DataModel.find(this.readable(prefix)), prefix)
  },

  async getSource(id, name, mapRef, prefix) {
    // See getMap: with no identifier the filter is just { user } and an arbitrary source of
    // that user would be returned. Use GET /sources to list them.
    if (!id && !name && !mapRef) throw { code: 400, message: "BAD REQUEST.\nid, name or mapRef is required" }
    // The id may legitimately be a NAME. Copy it into name BEFORE clearing it:
    // doing it after (name = id, with id already undefined) silently lost the value
    // and the lookup degenerated into findOne({ name: undefined }).
    if (id && !mongoose.Types.ObjectId.isValid(id)) {
      if (!name)
        name = id
      id = undefined
    }
    let source = await this.findReadable(Source, mapRef ? { mapRef: mapRef } : id ? { _id: id } : { name }, prefix)
    if (!source) throw { code: 404, message: "NOT FOUND" }
    return source
  },

  async getMap(id, name, description, prefix) {
    // Without any identifier the query below is just { user }, so findOne would return an
    // ARBITRARY map of that user as if it were the requested one. Use GET /maps to list them.
    if (!id && !name && !description) throw { code: 400, message: "BAD REQUEST.\nid, name or description is required" }
    // Same treatment already applied to sources and Data Models: a mapID/adapterID may be
    // a NAME rather than an ObjectId. Without this, Mongo raises
    // "CastError: Cast to ObjectId failed for value ... at path _id for model map".
    if (id && !mongoose.Types.ObjectId.isValid(id)) {
      if (!name)
        name = id
      id = undefined
    }
    let query = { }
    if (name)
      query.name = name
    if (description)
      query.description = description
    logger.debug(query)
    let map = await this.findReadable(Map, id ? { _id: id } : query, prefix)
    if (!map) throw { code: 404, message: "NOT FOUND" }
    if (map.dataModel)
      map.dataModel = this.dataModelDeClean(map.dataModel)
    return map
  },

  async getDataModel(id, name, mapRef, prefix) {
    // See getMap: with no identifier an arbitrary dataModel would be returned.
    // Use GET /dataModels to list them.
    if (!id && !name && !mapRef) throw { code: 400, message: "BAD REQUEST.\nid, name or mapRef is required" }
    // See getSource: name must be taken from id before id is cleared.
    if (id && !mongoose.Types.ObjectId.isValid(id)) {
      if (!name)
        name = id
      id = undefined
    }
    let dataModel = await this.findReadable(DataModel, mapRef ? { mapRef: mapRef } : id ? { _id: id } : { name }, prefix)
    if (!dataModel) throw { code: 404, message: "NOT FOUND" }
    dataModel.dataModel = this.dataModelDeClean(dataModel.dataModel)
    return dataModel
  },

  async parseDataModelSchema(schemaPath) {

    return RefParser.dereference(schemaPath).then((schema) => {

      var rootProperties

      if (schema.allOf) {
        rootProperties = schema.allOf.pop().properties;

        for (var allOf of schema.allOf) {

          if (allOf.allOf) {
            // nested allOf 
            for (var nestedAllOf of allOf.allOf) {
              let head = nestedAllOf.properties;
              for (let key in head) {
                rootProperties[key] = head[key];
              }
            }
          } else if (allOf.properties) {
            let head = allOf.properties;
            for (let key in head) {
              rootProperties[key] = head[key];
            }
          }
        }
      }
      else rootProperties = schema.properties
      schema.allOf = new Array({ properties: rootProperties });
      if (schema.properties) {
        schema.allOf[0].properties = { ...schema.allOf[0].properties, ...schema.properties }
        schema.properties = undefined
      }

      return new Promise((resolve, reject) => {
        resolve(schema);
      });
    });

  },

  async dereferenceSchema(schema) {
    let schemaCleaned = this.dataModelDeClean(schema)
    let schemaFixed = this.dataModelRefFix(schemaCleaned)
    let schemaDereferenced = await this.parseDataModelSchema(schemaFixed)
    return schemaDereferenced
  },

  async insertSource(name, id, source, path, mapRef, bucket, prefix) {
    let insertedSource, map
    // name is mandatory here: state it explicitly instead of relying on name.replaceAll
    // throwing TypeError, which yields an opaque 400.
    if (!name) throw { code: 400, message: "BAD REQUEST.\nname is required" }
    name = name.replaceAll("/", "-")

    if (!source)
      throw { error: "source is required" }
    if (path == "")
      path = undefined
    // See insertDataModel: resolve by _id when mapRef is a real ObjectId, so the link no
    // longer depends on map and source sharing the same name.
    if (mapRef) {
      map = mongoose.Types.ObjectId.isValid(mapRef)
        ? (await Map.findOne({ _id: mapRef, user: (prefix?.split("/")[0] || "shared") }))
        : (await Map.findOne({ name, user: (prefix?.split("/")[0] || "shared") }))
      // a mapRef that is not a mapper record: 404 (it went on as a source without mapper)
      if (!map)
        throw { code: 404, message: "No mapper record found for mapRef" }
      mapRef = map._id
    }
    // Without mapRef: a standalone source (a version, a source for several mapper records), used by the mapper records
    // saved with its id (sourceDataID) and kept when they are deleted. Its name is unique among the sources of the
    // user; the source of a mapper record (mapRef) can have any name, one per mapper record.
    if (!mapRef && await Source.exists({ name, user: (prefix?.split("/")[0] || "shared") }))
      throw { code: 400, message: "BAD REQUEST.\na source with this name already exists" }
    if (mapRef && await Source.exists({ mapRef: mapRef.toString() }))
      throw { code: 400, message: "BAD REQUEST.\nthis mapper record has its source already: modify it (PUT /source)" }
    {
      insertedSource = (await Source.insertMany([typeof source === 'string' ? {
        name: name,
        id: id,
        sourceCSV: source,
        user: (prefix?.split("/")[0] || "shared"),
        mapRef: mapRef?.toString()
      } : {
        name: name,
        id: id,
        source: source,
        path,
        user: (prefix?.split("/")[0] || "shared"),
        mapRef: mapRef?.toString()
      }]))[0]
      if (mapRef) {
        map.sourceDataID = insertedSource._id.toString()
        //map.sourceData = undefined
        logger.debug("INSERT SOURCE\n", map)
        await this.modifyMap(map.name, map._id, map.map, map.dataModel, map.status, map.description, undefined, undefined, insertedSource._id.toString(), undefined, undefined, map.dataModelIn, map.dataModelID, map.dataModelURL, map.config, map.sourceDataType, map.path, bucket, prefix)
        //logger.debug("INSERT SOURCE NEW MAP\n", await Map.findByIdAndUpdate(mapRef.toString(), { $unset: { sourceData: "" } }, map))
      }
      return insertedSource
    }
  }, //TODO replace with insertOne

  async insertMap(name, id, map, dataModel, status, description,
    sourceData, sourceDataMinio, sourceDataID, sourceDataIn, sourceDataURL, dataModelIn, dataModelID, dataModelURL,
    mapConfig, sourceDataType, path, bucketName, prefix) {
    // See insertSource: name is mandatory, make it explicit.
    if (!name) throw { code: 400, message: "BAD REQUEST.\nname is required" }
    name = name.replaceAll("/", "-")
    if (path == "")
      path = undefined
    if ((!dataModelIn && !dataModelID && !dataModelURL && !dataModel))
      throw { error: "schema is required" }
    if (dataModel)
      dataModel = this.dataModelClean(dataModel, {})

    let newMapper = {
      name: name,
      id: id,
      map: map,
      dataModel: dataModel,
      status: status,
      description: description,
      sourceData,
      sourceDataMinio,
      sourceDataID,
      sourceDataIn,
      sourceDataURL,
      dataModelIn,
      dataModelID,
      dataModelURL,
      config: mapConfig,
      sourceDataType,
      path,
      user: (prefix?.split("/")[0] || "shared")
    }

    if (common.isMinioWriterActive()) {

      let objectName = (
        //sourceDataMinio?.name || 
        (prefix + "/" + name)).replace(configGlobal.minioWriter.defaultInputFolderName, configGlobal.minioWriter.defaultOutputFolderName) //.toLowerCase()
      if (objectName.substring(objectName.length - 5) != ".json")
        objectName = objectName + ".json"

      objectName = objectName.split("/")
      objectName[objectName.length - 1] = name

      let minioName = ""
      for (substring of objectName)
        minioName = minioName + "/" + substring
      minioName = minioName + ".json"
      await minioWriter.stringUpload(bucketName, minioName, JSON.stringify(newMapper))
    }

    if (!await Map.findOne({
      name,
      user: (prefix?.split("/")[0] || "shared")
    })) {
      let insertedMap = (await Map.insertMany([newMapper]))[0]
      // a source / schema that cannot be referenced (404 when it does not exist): the map is not kept. Without await
      // the deleteOne was never executed (a Mongoose query runs when awaited) and the map stayed.
      if (sourceDataID)
        try {
          await this.assignSource(sourceDataID, insertedMap._id)
        }
        catch (error) {
          logger.error(error)
          await Map.deleteOne({ _id: insertedMap._id })
          throw { code: error.code || 400, error: "Error during source assignment" }
        }
      if (dataModelID)
        try {
          await this.assignSchema(dataModelID, insertedMap._id)
        }
        catch (error) {
          logger.error(error)
          await Map.deleteOne({ _id: insertedMap._id })
          if (sourceDataID) await this.deAssignSource(sourceDataID, insertedMap._id)
          throw { code: error.code || 400, error: "Error during schema assignment" }
        }
      return insertedMap
    }
    throw { "error": "name already exists" }
  },//TODO replace with insertOne

  async insertDataModel(name, id, dataModel, mapRef, bucket, prefix) {
    let insertedDataModel, map
    // See insertSource: name is mandatory, make it explicit.
    if (!name) throw { code: 400, message: "BAD REQUEST.\nname is required" }
    name = name.replaceAll("/", "-")
    if (!dataModel)
      throw { error: "schema is required" }
    if (dataModel) dataModel = this.dataModelClean(dataModel, {})
    // mapRef was only used as a boolean and the map was resolved by NAME, which silently
    // required map, source and dataModel to share the same name. When mapRef is a real
    // ObjectId (what the frontend always sends) use it; keep the name lookup as fallback.
    if (mapRef) {
      map = mongoose.Types.ObjectId.isValid(mapRef)
        ? await Map.findOne({ _id: mapRef, user: (prefix?.split("/")[0] || "shared") })
        : await Map.findOne({ name, user: (prefix?.split("/")[0] || "shared") })
      // see insertSource
      if (!map)
        throw { code: 404, message: "No mapper record found for mapRef" }
      mapRef = map._id
    }
    // without mapRef: a standalone data model, see insertSource
    if (!mapRef && await DataModel.exists({ name, user: (prefix?.split("/")[0] || "shared") }))
      throw { code: 400, message: "BAD REQUEST.\na data model with this name already exists" }
    if (mapRef && await DataModel.exists({ mapRef: mapRef.toString() }))
      throw { code: 400, message: "BAD REQUEST.\nthis mapper record has its data model already: modify it (PUT /dataModel)" }
    {
      insertedDataModel = (await DataModel.insertMany([{ name: name, id: id, dataModel: dataModel, user: (prefix?.split("/")[0] || "shared"), mapRef: mapRef?.toString() }]))[0]
      if (mapRef) {
        //map.dataModelID = insertedDataModel._id.toString()
        //map.dataModel = undefined
        //logger.debug("INSERT SCHEMA NEW MAP PUT\n", await Map.findByIdAndUpdate(mapRef.toString(), { $unset: { dataModel: "" } }, { dataModelID: insertedDataModel._id.toString() }))
        await this.modifyMap(map.name, map._id, map.map, undefined, map.status, map.description, map.sourceData, map.sourceDataMinio, map.sourceDataID, map.sourceDataIn, map.sourceDataURL, undefined, insertedDataModel._id.toString(), undefined, map.config, map.sourceDataType, map.path, bucket, prefix)
        logger.debug("INSERT SCHEMA NEW MAP GET\n", await Map.findById(mapRef.toString()))

      }
      return insertedDataModel
    }
    /*logger.debug(mapRef)
    logger.debug(await DataModel.findOne({ name }))
    logger.debug(await DataModel.findOne({ mapRef: mapRef.toString() }))
    logger.debug(mapRef || !await DataModel.findOne({ name })) && !await DataModel.findOne({ mapRef: mapRef.toString() })*/
  },//TODO replace with insertOne

  // The source of the mapper record mapRef, the one named name, or (recordId, its _id) that one, a standalone one too.
  async modifySource(name, id, source, path, mapRef, bucket, prefix, recordId) {
    let insertedSource, map
    // Explicit guard: findOneAndReplace({ name, user }) below collapses to { user } when name
    // is undefined (Mongoose strips undefined from filters), replacing an ARBITRARY source.
    // Until now this was prevented only accidentally, by name.replaceAll throwing TypeError.
    if (!name) throw { code: 400, message: "BAD REQUEST.\nname is required" }
    name = name.replaceAll("/", "-")
    if (!source)
      throw { error: "source is required" }
    if (path == "") path = undefined
    const user = prefix?.split("/")[0] || "shared"
    if (recordId && !mongoose.Types.ObjectId.isValid(recordId))
      throw { code: 404, message: "NOT FOUND" }
    // See insertDataModel: resolve by _id when mapRef is a real ObjectId, so the link no
    // longer depends on map, source and dataModel sharing the same name.
    if (mapRef && !recordId) {
      map = mongoose.Types.ObjectId.isValid(mapRef)
        ? (await Map.findOne({ _id: mapRef, user }))
        : (await Map.findOne({ name, user }))
      mapRef = map?._id?.toString()
    }
    const current = await Source.findOne(recordId ? { _id: recordId, user } : mapRef ? { mapRef } : { name, user }, { isAlsoReferencedBy: 1, mapRef: 1, name: 1, sharedWithUsers: 1 })
    if (!current) {
      if (!map) await this.forbidShared(Source, recordId ? { _id: recordId } : { name }, prefix)
      // a mapper record without a source of its own (it uses a standalone one, or none): a new one, its own (the
      // editor saves the source of a record with PUT when a source with that name exists)
      if (map)
        return await this.withUsers(await this.insertSource(name, id, source, path, mapRef, bucket, prefix), "source", "sourceDataID")
      throw { code: 404, message: "NOT FOUND" }
    }
    if (!current.mapRef && name != current.name && await Source.exists({ name, user, _id: { $ne: current._id } }))
      throw { code: 400, message: "BAD REQUEST.\na source with this name already exists" }
    // the mapper records referencing it keep referencing it (the replace dropped isAlsoReferencedBy), its owner stays
    const owner = recordId ? current.mapRef : (mapRef || current.mapRef)
    const isAlsoReferencedBy = current.isAlsoReferencedBy
    insertedSource = await Source.findOneAndReplace({ _id: current._id }, typeof source === 'string' ?
      { name: name, id: id, sourceCSV: source, user, mapRef: owner?.toString(), isAlsoReferencedBy, sharedWithUsers: current.sharedWithUsers } :
      { name: name, id: id, source: source, path: path, user, mapRef: owner?.toString(), isAlsoReferencedBy, sharedWithUsers: current.sharedWithUsers }, { returnDocument: "after" })
    // the mapper that created it is linked to it again only if it does not use another source now
    if (map && (!map.sourceDataID || map.sourceDataID == insertedSource._id.toString())) {
      //map.sourceDataID = insertedSource._id.toString()
      //map.sourceData = undefined
      await this.modifyMap(map.name, map._id, map.map, map.dataModel, map.status, map.description, undefined, undefined, insertedSource._id.toString(), undefined, undefined, map.dataModelIn, map.dataModelID, map.dataModelURL, map.config, map.sourceDataType, map.path, bucket, prefix)
    }
    return await this.withUsers(insertedSource, "source", "sourceDataID")
  },

  /* The record saved (the new content) with usedBy: the mapper records using it ({ _id, name }), the ones the change
   * applies to. Logged when they are more than one: a shared source / data model changed for all of them. */
  async withUsers(record, what, field) {
    const usedBy = (await Map.find({ [field]: record._id.toString() }, { name: 1 }).lean()).map(map => ({ _id: map._id.toString(), name: map.name }))
    if (usedBy.length > 1)
      logger.warn(`The ${what} "${record.name}" (${record._id}) changed for ${usedBy.length} mapper records: ${usedBy.map(map => '"' + map.name + '"').join(", ")}`)
    return { ...(record.toObject ? record.toObject() : record), usedBy }
  },

  async assignSource(id, mapRef) {

    logger.debug(id, mapRef)
    if (!id || !mapRef)
      throw { error: "id or mapRef not specified" }
    let source = mongoose.Types.ObjectId.isValid(id) && await Source.findById(id)
    if (!source)
      throw { code: 404, message: "No source found" }
    if (source.mapRef == mapRef.toString())
      return "Map already own this source"
    if (!source.isAlsoReferencedBy)
      source.isAlsoReferencedBy = [mapRef.toString()]
    else if (!source.isAlsoReferencedBy.includes(mapRef.toString()))
      source.isAlsoReferencedBy.push(mapRef.toString())
    return await source.save()
  },

  async deAssignSource(id, mapRef) {

    logger.debug(id, mapRef)
    if (!id || !mapRef)
      return logger.warn("id or mapRef not specified")
    let source = await Source.findById(id)
    if (!source)
      return logger.warn("No source found")
    if (!source.isAlsoReferencedBy)
      return logger.warn("Primary ref map cannot lose source possession")
    //return await Source.findOneAndReplace({ _id: id }, { $unset: { [mapRef]: 1 } })
    return await Source.findOneAndUpdate({ _id: id }, { $pull: { isAlsoReferencedBy: mapRef.toString() } })
  },

  async assignSchema(id, mapRef) {

    logger.debug(id, mapRef)
    if (!id || !mapRef)
      throw { error: "id or mapRef not specified" }
    let schema = mongoose.Types.ObjectId.isValid(id) && await DataModel.findById(id)
    if (!schema)
      throw { code: 404, message: "No schema found" }
    if (schema.mapRef == mapRef.toString())
      return "Map already own this schema"
    if (!schema.isAlsoReferencedBy)
      schema.isAlsoReferencedBy = [mapRef.toString()]
    else if (!schema.isAlsoReferencedBy.includes(mapRef.toString()))
      schema.isAlsoReferencedBy.push(mapRef.toString())
    return await schema.save()
  },

  async deAssignSchema(id, mapRef) {

    logger.debug(id, mapRef)
    if (!id || !mapRef)
      return logger.warn("id or mapRef not specified")
    let dataModel = await DataModel.findById(id)
    if (!dataModel)
      return logger.warn("No schema found")
    if (!dataModel.isAlsoReferencedBy)
      return logger.warn("Primary ref map cannot lose schema possession")
    //return await DataModel.findOneAndReplace({ _id: id }, { $unset: { [mapRef]: 1 } })
    return await DataModel.findOneAndUpdate({ _id: id }, { $pull: { isAlsoReferencedBy: mapRef.toString() } })
  },

  /* The mapper record mapRef no longer uses this source / data model (it uses another one): it stops referencing it, and
   * if it was its owner (mapRef) the record passes to another mapper record referencing it, or becomes standalone (kept
   * when mapRef is deleted; deleted from the Sources / Schemas of the GUI). deAssign removes only a reference. */
  async releaseSource(id, mapRef) {
    return await this.release(Source, id, mapRef)
  },

  async releaseSchema(id, mapRef) {
    return await this.release(DataModel, id, mapRef)
  },

  async release(Model, id, mapRef) {
    if (!id || !mapRef || !mongoose.Types.ObjectId.isValid(id)) return
    const record = await Model.findById(id)
    if (!record) return logger.warn("release: no record " + id)
    mapRef = mapRef.toString()
    const others = (record.isAlsoReferencedBy || []).filter(ref => ref != mapRef)
    if (record.mapRef == mapRef)
      record.mapRef = others.shift()
    record.isAlsoReferencedBy = others
    return await record.save()
  },

  call: 0,

  dataModelClean(dataModel, dataModelCleaned) {
    this.call++;
    for (let key in dataModel)
      if (Array.isArray(dataModel[key]))
        dataModelCleaned[key] = this.dataModelClean(dataModel[key], dataModelCleaned[key] || [])
      else if (typeof dataModel[key] == "object")
        dataModelCleaned[key] = this.dataModelClean(dataModel[key], dataModelCleaned[key] || {})
      else if (key.startsWith("$"))
        dataModelCleaned["dollar" + key.substring(1)] = dataModel[key] //dataModel[key] = undefined
      else
        dataModelCleaned[key] = dataModel[key]
    return dataModelCleaned
  },

  dataModelRefFix(dataModel) {
    this.call++;
    for (let key in dataModel) {
      if (Array.isArray(dataModel[key]) || typeof dataModel[key] == "object")
        dataModel[key] = this.dataModelRefFix(dataModel[key])
      else if (key.startsWith("$") && !dataModel[key].startsWith("http"))
        dataModel[key] = configGlobal.modelSchemaFolder + "//" + JSON.parse(JSON.stringify(dataModel[key]))
    }
    return dataModel
  },

  dataModelDeClean(dataModel) {
    this.call++;
    //logger.debug(this.call)
    for (let key in dataModel) {
      //logger.debug(key)
      if (Array.isArray(dataModel[key]) || typeof dataModel[key] == "object")
        dataModel[key] = this.dataModelDeClean(dataModel[key])
      else if (key.startsWith("dollar")) {
        dataModel["$" + key.substring(6)] = dataModel[key]
        dataModel[key] = undefined
      }
    }
    return dataModel
  },

  async modifyMap(name, id, map, dataModel, status, description, sourceData, sourceDataMinio, sourceDataID, sourceDataIn, sourceDataURL, dataModelIn, dataModelID, dataModelURL,
    mapConfig, sourceDataType, path, bucketName, prefix) {
    // See modifySource: without this the findOneAndReplace({ name, user }) below would replace
    // an arbitrary map of that user.
    if (!name) throw { code: 400, message: "BAD REQUEST.\nname is required" }
    name = name.replaceAll("/", "-")

    //if (dataModel && dataModel.$schema)
    //    dataModel.schema = dataModel.$schema

    //if (dataModel && dataModel.$id)
    //    dataModel.id = dataModel.$id

    //if (dataModel) dataModel.$schema = dataModel.$id = undefined

    if ((!dataModelIn && !dataModelID && !dataModelURL && !dataModel))
      throw { error: "schema is required" }

    if (path == "") path = undefined

    if (dataModel) dataModel = this.dataModelClean(dataModel, {})

    let newMapper = {
      name: name,
      id: id,
      map: map,
      dataModel: dataModel,
      status: status,
      description: description,
      sourceData,
      sourceDataMinio,
      sourceDataID,
      sourceDataIn,
      sourceDataURL,
      dataModelIn,
      dataModelID,
      dataModelURL,
      config: mapConfig,
      sourceDataType,
      user: prefix?.split("/")[0] || "shared",
      path
    }
    // an unknown map, or a source / schema that does not exist: 404, before writing anything (an unknown map was a
    // TypeError on oldMap, after the copy on MinIO)
    const current = await Map.findOne({ name, user: prefix?.split("/")[0] || "shared" }, { sourceDataID: 1, dataModelID: 1 })
    if (!current) {
      await this.forbidShared(Map, { name }, prefix)
      throw { code: 404, message: "NOT FOUND" }
    }
    if (sourceDataID && sourceDataID != current.sourceDataID && !(mongoose.Types.ObjectId.isValid(sourceDataID) && await Source.exists({ _id: sourceDataID })))
      throw { code: 404, message: "No source found" }
    if (dataModelID && dataModelID != current.dataModelID && !(mongoose.Types.ObjectId.isValid(dataModelID) && await DataModel.exists({ _id: dataModelID })))
      throw { code: 404, message: "No schema found" }
    if (common.isMinioWriterActive()) {

      let objectName = (
        //sourceDataMinio?.name || 
        (prefix + "/" + name)).replace(configGlobal.minioWriter.defaultInputFolderName, configGlobal.minioWriter.defaultOutputFolderName) //.toLowerCase()
      if (objectName.substring(objectName.length - 5) != ".json")
        objectName = objectName + ".json"

      objectName = objectName.split("/")
      objectName[objectName.length - 1] = name

      let minioName = ""
      for (substring of objectName)
        minioName = minioName + "/" + substring
      minioName = minioName + ".json"
      await minioWriter.stringUpload(bucketName, minioName, JSON.stringify(newMapper))
    }
    let oldMap = await Map.findOneAndReplace({ name, user: prefix?.split("/")[0] || "shared" }, newMapper)
    logger.debug(oldMap)
    // The map now uses another source / schema: it stops referencing the old one and references the new one (so
    // deleting the owner of the new one passes it to this map instead of deleting it). These calls had the map id
    // as the only argument, so they did nothing.
    // Another source / schema, or none (data inline, url...): the old one is released, also as owner (it passes to
    // another mapper record that uses it, or becomes standalone). The editor saves the source / schema before the
    // record, with their ids: a record saved without them no longer uses them.
    const mapRef = oldMap._id.toString()
    if (oldMap.sourceDataID && oldMap.sourceDataID != sourceDataID)
      await this.releaseSource(oldMap.sourceDataID, mapRef)
    if (sourceDataID && oldMap.sourceDataID != sourceDataID)
      await this.assignSource(sourceDataID, mapRef)
    if (oldMap.dataModelID && oldMap.dataModelID != dataModelID)
      await this.releaseSchema(oldMap.dataModelID, mapRef)
    if (dataModelID && oldMap.dataModelID != dataModelID)
      await this.assignSchema(dataModelID, mapRef)
    return oldMap
  },

  // see modifySource
  async modifyDataModel(name, id, dataModel, mapRef, bucket, prefix, recordId) {
    let insertedDataModel, map
    // See modifySource: guards the findOneAndReplace({ name, user }) below.
    if (!name) throw { code: 400, message: "BAD REQUEST.\nname is required" }
    name = name.replaceAll("/", "-")

    if (!dataModel)
      throw { error: "schema is required" }
    const received = dataModel
    dataModel = this.dataModelClean(JSON.parse(JSON.stringify(dataModel)), {})
    const user = prefix?.split("/")[0] || "shared"
    if (recordId && !mongoose.Types.ObjectId.isValid(recordId))
      throw { code: 404, message: "NOT FOUND" }
    // See insertDataModel: resolve by _id when mapRef is a real ObjectId, so the link no
    // longer depends on map, source and dataModel sharing the same name.
    if (mapRef && !recordId) {
      map = mongoose.Types.ObjectId.isValid(mapRef)
        ? (await Map.findOne({ _id: mapRef, user }))
        : (await Map.findOne({ name, user }))
      mapRef = map?._id?.toString()
    }
    const current = await DataModel.findOne(recordId ? { _id: recordId, user } : mapRef ? { mapRef } : { name, user }, { isAlsoReferencedBy: 1, mapRef: 1, name: 1, sharedWithUsers: 1 })
    if (!current) {
      if (!map) await this.forbidShared(DataModel, recordId ? { _id: recordId } : { name }, prefix)
      if (map)
        return await this.withUsers(await this.insertDataModel(name, id, received, mapRef, bucket, prefix), "data model", "dataModelID")
      throw { code: 404, message: "NOT FOUND" }
    }
    if (!current.mapRef && name != current.name && await DataModel.exists({ name, user, _id: { $ne: current._id } }))
      throw { code: 400, message: "BAD REQUEST.\na data model with this name already exists" }
    const owner = recordId ? current.mapRef : (mapRef || current.mapRef)
    insertedDataModel = await DataModel.findOneAndReplace({ _id: current._id },
      { name: name, id: id, dataModel: dataModel, user, mapRef: owner?.toString(), isAlsoReferencedBy: current.isAlsoReferencedBy, sharedWithUsers: current.sharedWithUsers }, { returnDocument: "after" })
    // see modifySource
    if (map && (!map.dataModelID || map.dataModelID == insertedDataModel._id.toString())) {
      map.dataModelID = insertedDataModel._id.toString()
      //map.dataModel = undefined
      await this.modifyMap(map.name, map._id, map.map, undefined, map.status, map.description, map.sourceData, map.sourceDataMinio, map.sourceDataID, map.sourceDataIn, map.sourceDataURL, undefined, insertedDataModel._id.toString(), undefined, map.config, map.sourceDataType, map.path, bucket, prefix)
    }
    return await this.withUsers(insertedDataModel, "data model", "dataModelID")
  },

  /* A mapper record uses the source / data model id (a standalone one, or of another mapper record), in place of what
   * it used: its data inline, its url, its file are dropped (they would win over the id), the type of the source
   * follows the source (CSV, Excel, JSON). The one it used is released (releaseSource). */
  async useSource(mapRef, sourceDataID, prefix, bucket) {
    const user = prefix?.split("/")[0] || "shared"
    if (!mapRef || !sourceDataID) throw { code: 400, message: "BAD REQUEST.\nmapRef and sourceDataID are required" }
    const map = mongoose.Types.ObjectId.isValid(mapRef) && await Map.findOne({ _id: mapRef, user })
    if (!map) throw { code: 404, message: "No mapper record found" }
    // a source of the user or a shared one (read only: only referenced)
    const source = mongoose.Types.ObjectId.isValid(sourceDataID) && await this.findReadable(Source, { _id: sourceDataID }, prefix)
    if (!source) throw { code: 404, message: "No source found" }
    const content = source.sourceCSV ?? source.source
    const sourceDataType = typeof content == "string"
      ? (excel.isExcelBase64(content) ? "excel" : "csv")
      : (["json", "geojson"].includes(map.sourceDataType) ? map.sourceDataType : "json")
    await this.modifyMap(map.name, map.id, map.map, map.dataModel, map.status, map.description, undefined, undefined, source._id.toString(), undefined, undefined,
      map.dataModelIn, map.dataModelID, map.dataModelURL, map.config, sourceDataType, map.path, bucket, prefix)
    // its own source, if it did not use it at that moment (the editor saves the record without sourceDataID before
    // the source): released too
    for (const own of await Source.find({ mapRef: map._id.toString(), _id: { $ne: source._id } }, { _id: 1 }))
      await this.releaseSource(own._id, map._id)
    return await Map.findById(map._id)
  },

  async useDataModel(mapRef, dataModelID, prefix, bucket) {
    const user = prefix?.split("/")[0] || "shared"
    if (!mapRef || !dataModelID) throw { code: 400, message: "BAD REQUEST.\nmapRef and dataModelID are required" }
    const map = mongoose.Types.ObjectId.isValid(mapRef) && await Map.findOne({ _id: mapRef, user })
    if (!map) throw { code: 404, message: "No mapper record found" }
    const dataModel = mongoose.Types.ObjectId.isValid(dataModelID) && await this.findReadable(DataModel, { _id: dataModelID }, prefix)
    if (!dataModel) throw { code: 404, message: "No schema found" }
    await this.modifyMap(map.name, map.id, map.map, undefined, map.status, map.description, map.sourceData, map.sourceDataMinio, map.sourceDataID, map.sourceDataIn, map.sourceDataURL,
      undefined, dataModel._id.toString(), undefined, map.config, map.sourceDataType, map.path, bucket, prefix)
    // see useSource
    for (const own of await DataModel.find({ mapRef: map._id.toString(), _id: { $ne: dataModel._id } }, { _id: 1 }))
      await this.releaseSchema(own._id, map._id)
    return await Map.findById(map._id)
  },

  async deleteSource(id, name, prefix) {
    // Without an identifier the filter would be { name: undefined, user }, and Mongoose STRIPS
    // undefined, leaving { user }: deleteOne would then remove an ARBITRARY source of that user.
    if (!id && !name) throw { code: 400, message: "BAD REQUEST.\nid or name is required" }
    // Source, not DataModel: the mapRef check was reading the wrong collection.
    let source = await Source.findOne(id ? { _id: id, user: (prefix?.split("/")[0] || "shared") } : { name, user: (prefix?.split("/")[0] || "shared") })
    if (!source) {
      await this.forbidShared(Source, id ? { _id: id } : { name }, prefix)
      throw { code: 404, message: "NOT FOUND" }
    }
    // blocked while a mapper uses it (its sourceDataID), not because of mapRef: that is the mapper that created it, which
    // may use another source now (and a source created with a mapper could never be deleted)
    const users = await Map.find({ sourceDataID: source._id.toString() }, { name: 1 })
    if (users.length)
      throw { code: 400, message: "BAD REQUEST.\nThe source is used by the mapper records " + users.map(map => '"' + map.name + '"').join(", ") + ": delete them or change their source before." }
    return await Source.deleteOne(id ? { _id: id, user: (prefix?.split("/")[0] || "shared") } : { name, user: (prefix?.split("/")[0] || "shared") })
  },

  async deleteMap(id, name, prefix, bucket) {

    // See deleteSource: with neither identifier the filter collapses to { user } and findOne
    // would happily return SOME map, which would then be deleted together with its cascade.
    if (!id && !name) throw { code: 400, message: "BAD REQUEST.\nid or name is required" }
    // Fail fast when the map does not exist. Optional chaining here would be actively harmful:
    // with both id and mapRef undefined the filters below become { mapRef: undefined, user },
    // and Mongoose STRIPS undefined from filters, so deleteOne({ user }) would delete an
    // arbitrary source and dataModel of that user. Verified on mongoose 8.8.1.
    // A single lookup also replaces the two identical queries that were here.
    let map = await Map.findOne(id ? { _id: id, user: (prefix?.split("/")[0] || "shared") } : { name, user: (prefix?.split("/")[0] || "shared") })
    if (!map) {
      await this.forbidShared(Map, id ? { _id: id } : { name }, prefix)
      throw { code: 404, message: "NOT FOUND" }
    }
    let mapRef = map._id
    // the copy of the map on MinIO, only with the MinIO writer (as insertMap / modifyMap): without it minioWriter is
    // null and every delete answered 400 "Cannot read properties of null (reading 'deleteObject')"
    if (common.isMinioWriterActive() && minioWriter)
      await minioWriter.deleteObject(bucket, (prefix || "shared").split("/")[0] + "/private generic data/" + map.name + ".json")
    if (map?.sourceDataID)
      await this.deAssignSource(map.sourceDataID, map._id)
    if (map?.dataModelID)
      await this.deAssignSchema(map.dataModelID, map._id)
    let deletion = await Map.deleteOne(id ? { _id: id, user: (prefix?.split("/")[0] || "shared") } : { name, user: (prefix?.split("/")[0] || "shared") })
    //if (map.sourceDataID) {
    let source = await Source.findOne({ mapRef: (id || mapRef), user: (prefix?.split("/")[0] || "shared") })
    // ?. must guard isAlsoReferencedBy too, not just source: modifySource/insertSource replace
    // the document WITHOUT that field, so on any source created through the normal flow it is
    // undefined and `source?.isAlsoReferencedBy[0]` threw TypeError.
    if (source?.isAlsoReferencedBy?.[0]) {
      source.mapRef = source.isAlsoReferencedBy.shift()
      logger.debug(source)
      await source.save()
    }
    else
      await Source.deleteOne({ mapRef: (id || mapRef), user: (prefix?.split("/")[0] || "shared") })
    //}
    //if (map.dataModelID) {
    let dataModel = await DataModel.findOne({ mapRef: (id || mapRef), user: (prefix?.split("/")[0] || "shared") })
    // See the source above: isAlsoReferencedBy may be undefined on records created by the
    // normal flow, so it needs its own ?. too.
    if (dataModel?.isAlsoReferencedBy?.[0]) {
      dataModel.mapRef = dataModel.isAlsoReferencedBy.shift()
      logger.debug(dataModel)
      await dataModel.save()
    }
    else
      await DataModel.deleteOne({ mapRef: (id || mapRef), user: (prefix?.split("/")[0] || "shared") })
    //}
    if (deletion.deletedCount)
      return deletion
    throw { code: 404, message: "NOT FOUND" }

  },

  async deleteDataModel(id, name, prefix) {
    // See deleteSource: an empty filter would delete an arbitrary dataModel of that user.
    if (!id && !name) throw { code: 400, message: "BAD REQUEST.\nid or name is required" }
    let dataModel = await DataModel.findOne(id ? { _id: id, user: (prefix?.split("/")[0] || "shared") } : { name, user: (prefix?.split("/")[0] || "shared") })
    if (!dataModel) {
      await this.forbidShared(DataModel, id ? { _id: id } : { name }, prefix)
      throw { code: 404, message: "NOT FOUND" }
    }
    // see deleteSource
    const users = await Map.find({ dataModelID: dataModel._id.toString() }, { name: 1 })
    if (users.length)
      throw { code: 400, message: "BAD REQUEST.\nThe schema is used by the mapper records " + users.map(map => '"' + map.name + '"').join(", ") + ": delete them or change their schema before." }
    return await DataModel.deleteOne(id ? { _id: id, user: (prefix?.split("/")[0] || "shared") } : { name, user: (prefix?.split("/")[0] || "shared") })
  },

  async getLogs(from, to) {

    if (from) {
      let date = new Date(from);
      from = date.getTime();
    }

    if (to) {
      let date = new Date(to);
      to = date.getTime();
    }

    let logs = from && to ?
      await Log.find({ timestamp: { $gte: parseInt(from), $lte: parseInt(to) } }) :
      from ?
        await Log.find({ timestamp: { $gte: parseInt(from) } }) :
        to ?
          await Log.find({ timestamp: { $lte: parseInt(to) } }) :
          await Log.find()
    let stringifiedLogs = ""
    //return logs
    for (let log of logs) {
      try {
        stringifiedLogs += log.messages
      }
      catch (error) {
        logger.error(error)
      }
      //console.debug(log.timestamp)
      //console.debug(Date.now()-log.timestamp)
    }
    return stringifiedLogs
  }
}