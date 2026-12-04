/* Excel sources (sourceDataType "xlsx", "xls" or "excel", or a file / url with those extensions): the rows of the sheet
 * named by the map (utils/decoders/excel.js), then mapped as the rows of a JSON source (jsonParser).
 */
const fs = require("fs")
const logger = require("percocologger")
const utils = require("../utils/utils")
const excel = require("../utils/decoders/excel")
const jsonParser = require("./jsonParser")

/** The bytes of the file: the content sent (rawSourceData), else the file path or the url (sourceData). */
async function fileContent(sourceData, rawSourceData) {
    if (rawSourceData !== undefined && rawSourceData !== null && !(Array.isArray(rawSourceData) && !rawSourceData.length))
        return rawSourceData
    if (sourceData && utils.httpPattern.test(sourceData.path)) {
        const download = require("../utils/downloader")
        return (await download(sourceData.path)).data
    }
    if (sourceData && sourceData.absolute)
        return fs.readFileSync(sourceData.absolute)
    throw excel.requestError("No Excel source: a file, an url or its content in base64")
}

async function sourceDataToRowStream(sourceData, map, schema, rowHandler, mappedHandler, finalizeProcess, NGSI_entity, minioObj, config, res, rawSourceData) {
    // out of the map before any row is mapped: it is not a field of the output
    const sheet = excel.takeSheetFromMap(map)
    const rows = excel.sheetRows(await fileContent(sourceData, rawSourceData), sheet)
    logger.info(`Excel source: ${rows.length} rows from sheet ${sheet === undefined ? "1" : `"${sheet}"`}`)
    await jsonParser.sourceDataToRowStream(null, map, schema, rowHandler, mappedHandler, finalizeProcess, NGSI_entity, minioObj, config, res, rows)
}

module.exports = { sourceDataToRowStream }
