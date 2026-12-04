const service = require("../services/service.js")
const utils = require("../../../utils/utils.js")
const common = require("../../../utils/common.js")
const { waiting } = utils
const log = require('../../../utils/logger')//.app(module);
const { Logger } = log
const logger = require('percocologger')
const fs = require("fs");
const EventEmitter = require('events');
const globalConfig = require("../../../../config.js")
const Session = require("../models/session.js");
const Output = require("../models/output.js");
const Source = require("../models/source.js");
const DataModel = require("../models/dataModel.js");
const { requestPayload } = require("../middlewares/auth.js");

// Sessions already ended (done or error). this[id] is deleted when a session ends, so without this a client
// polling GET /reportSync could not tell "finished" from "never existed". Kept for a while, then dropped.
const endedSessions = new Map()
const ENDED_SESSIONS_TTL = 60 * 60 * 1000

// MAPPING_REPORT while running and at the end. While running the total is not known yet (the source is
// streamed, the rows are counted as they come), so the second number is "?" until the session has ended.
function buildMappingReport(config, ended) {
    const rowNumber = config?.rowNumber || 0
    const total = ended ? rowNumber : "?"
    return {
        Processed_objects: rowNumber,
        Mapped_and_Validated_Objects: (config?.validCount || 0) + '-' + total,
        Mapped_and_NOT_Validated_Objects: (config?.unvalidCount || 0) + '-' + total,
    }
}

// Output for a synchronous client (no streamMode). sendOutput (utils.js) has already dropped the report when
// mappingReport is off, so it is only re-checked here. The old inline expression read
// outputFile[length - 1]["MAPPING_REPORT"] unguarded: with the report off and nothing else in the output (e.g.
// SDMX in light mode, whose rows are all in the parts, or a mapping with no rows) outputFile was [] and the
// TypeError was thrown inside the 'message' listener. It went back through deleteSession into
// printFinalReportAndSendResponse, whose catch swallowed it: the client never got an answer.
function outputForResponse(res, requestConfig) {
    const outputFile = Array.isArray(res.dmm?.outputFile) ? res.dmm.outputFile : []
    const config = res.dmm?.config || requestConfig
    if (!config?.mappingReport && outputFile[outputFile.length - 1]?.MAPPING_REPORT)
        return outputFile.slice(0, outputFile.length - 1)
    return outputFile
}

// X-Output-Count: how many objects the body carries (the final report excluded), so a client can tell a
// truncated or partially parsed body from a complete one without a second call. It costs nothing (the output
// is already in memory) and clients that do not need it simply ignore it. Streamed sessions have their own
// count in GET /reportSync (parts, MAPPING_REPORT.Processed_objects once completed).
function sendOutputWithCount(res, output) {
    if (!res.headersSent) {
        const last = output[output.length - 1]
        const count = output.length - (last?.MAPPING_REPORT || last?.ORION_REPORT ? 1 : 0)
        res.set('X-Output-Count', String(count))
        res.append('Access-Control-Expose-Headers', 'X-Output-Count')
    }
    res.send(output)
}

// The status of an error of the request (error.status / error.code 400-499, e.g. src/utils/decoders/excel.js): the
// others stay 500
function requestErrorStatus(error) {
    const status = Number(error?.status || error?.code)
    return Number.isInteger(status) && status >= 400 && status < 500 ? status : undefined
}

// Errors reach deleteSession as Error, string or plain object ({ error: "No map found" }): toString() of the last one
// is "[object Object]", which is what GET /reportSync and the 500 body used to say.
function errorText(error) {
    if (typeof error === "string")
        return error
    if (error instanceof Error)
        return error.toString()
    return error?.message || error?.error || JSON.stringify(error)
}

// The output of an ended session for GET /api/report when there is no session file: with sessionLocation.mongo only,
// the session is a document (utils.persistSessionToMongo). If it was beyond 16 MB its rows are in the output
// collection and the document keeps only the report: they are put back together, as the session file would have them.
async function outputFromMongoSession(id) {
    const session = await Session.findOne({ sessionId: id }).lean()
    const data = session?.data
    if (!data)
        return undefined
    if (!data.outputStoredInCollection)
        return data.outputFile
    const rows = await Output(id).find({}, { _id: 0 }).sort({ _id: 1 }).lean()
    return rows.concat(data.outputFile || [])
}

function rememberEndedSession(id, config, error) {
    if (!id || endedSessions.has(id)) // the first end wins (a session can be closed twice on error)
        return
    const now = Date.now()
    for (const [key, value] of endedSessions)
        if (now - value.endedAt > ENDED_SESSIONS_TTL)
            endedSessions.delete(key)
    endedSessions.set(id, {
        endedAt: now,
        status: error ? "error" : "done",
        error: error ? errorText(error) : undefined,
        parts: config?.partsWritten || 0,
        MAPPING_REPORT: buildMappingReport(config, true)
    })
    if (process.dmm?.feedback)
        delete process.dmm.feedback[id]
    process.dmm?.stopped?.delete(id)
}

// The status of a CRUD error: its code when it is an HTTP status (404 unknown record, 400 missing name), 400 otherwise
function crudStatus(error) {
    return Number.isInteger(error?.code) && error.code >= 400 && error.code < 600 ? error.code : 400
}

module.exports = {

    // not routes: exposed for tests/unit/sessionsCleanup.test.js
    _internals: { outputForResponse, sendOutputWithCount },

    // The client of a streamed mapping (config.waitForFeedback) has stored a part and lets the session go on.
    // ?id=<outputId>&part=<n>: the highest part acknowledged is kept, so a repeated feedback (a client retry after
    // a connection reset whose first attempt did arrive) is harmless and never unblocks the following part.
    // Without part: acknowledges whatever part is waiting (older clients); without id: any session.
    // &stop=true: the client does not want the rest (the GUI's preview of an SDMX source): the session waiting for
    // this feedback ends with the error "stopped by the client" (streamFeedback.waitForFeedback)
    feedback: async (req, res) => {
        const id = req.query.id
        const part = Number(req.query.part)
        if (id && String(req.query.stop) === "true") {
            if (!process.dmm)
                process.dmm = {}
            if (!process.dmm.stopped)
                process.dmm.stopped = new Set()
            process.dmm.stopped.add(id)
            logger.info("Stop received for session " + id)
            return res.send({ message: "Stop received" })
        }
        logger.info("Feedback received" + (id ? " for session " + id : " without session id") + (part ? ", part " + part : ""))
        if (!process.dmm)
            process.dmm = {}
        if (!process.dmm.feedback)
            process.dmm.feedback = {}
        const feedback = process.dmm.feedback
        if (id && part > 0)
            feedback[id] = Math.max(typeof feedback[id] === "number" ? feedback[id] : 0, part)
        else
            feedback[id || "*"] = true
        res.send({ message: "Feedback received" })
    },

    parse: async (req, res) => {
        let responseSent = false
        // answered already: by this handler, or by the mapping itself (utils/process.js answers some errors, e.g. a
        // wrong targetDataModel, on res directly). Sending again threw ERR_HTTP_HEADERS_SENT out of the handler, an
        // unhandled rejection that stopped the whole mapper.
        const answered = () => responseSent || res.headersSent
        logger.debug("Parse data")
        while (process.dataModelMapper?.lockMapping)
            await common.sleep(100, "parse waiting for lock")

        if (globalConfig.forceInitAfterMapping) {
            await waiting("parse")
            process.dataModelMapper.parse = "busy"
        }
        let { sourceData, map, decodeOptions, dataModel } = utils.bodyMapper(req.body, req.query)
        const emitter = new EventEmitter();
        emitter.on('message', (message) => {
            if (message == "delete") {
                logger.info("Deleting session ", id)
                //this[id] = null
                if (!req.query.streamMode && !answered()) {
                    try {
                        sendOutputWithCount(res, outputForResponse(res, req.body.config))
                    } catch (error) { // a throw here would end up swallowed upstream and leave the client hanging
                        logger.error(error)
                        if (!res.headersSent)
                            res.status(500).send(error.toString())
                    }
                    responseSent = true
                }
                /*Session.insertMany({ sessionId: id }).then(result => {
                    logger.log('session inserted');
                }).catch(err => {
                    logger.error(err);
                });*/
                delete this[id]
                logger.info(message, " ", id)
            }
            else if (message.toString().startsWith("error")) {
                logger.info("error")
                delete this[id]
                if (!answered()) {
                    res.status(res.dmm?.errorStatus || 500).send(message.toString().substring(5))
                    responseSent = true
                }
                logger.info(message, " ", id)
            }
            else {
                logger.info("Not recognized message for session ", id, ": ", message)
                //this[id] = null
                if (!answered()) {
                    sendOutputWithCount(res, outputForResponse(res, req.body.config).concat([message]))
                    responseSent = true
                }
                else
                    logger.error("Session ", id, ": message after the answer, not sent: ", message)
                delete this[id]
                //res.status(500).send(message)
                logger.info(message, " ", id)
            }
        });
        emitter.on('error', (error) => {
            logger.error("Error in parsing process for session ", id, ": ", error)
            logger.error(error)
            if (error.response) {
                logger.error(error.response.data)
                logger.error(error.request)
                if (!req.query.streamMode && !answered()) {
                    res.status(error.response.status).send(error.response.data)
                    responseSent = true
                }
            }
            else if (!answered()) {
                res.status(400).send(error.toString() == "[object Object]" ? error : error.toString())
                responseSent = true
            }
        })
        let id
        try {
            function deleteSession(error) {
                logger.info("Emitting delete for session ", id)
                rememberEndedSession(id, res.dmm?.config, error)
                res.dmm.sessionClosed = true
                utils.markSessionEnded(id)
                process.dataModelMapper.map = undefined
                process.dataModelMapper.resetConfig = undefined
                if (error) {
                    // an error of the request (a sheet not in the Excel file, a file that is not Excel...): its status
                    res.dmm.errorStatus = requestErrorStatus(error)
                    emitter.emit('message', "error" + errorText(error))
                }
                else
                    emitter.emit('message', "delete");
            }
            id = req.body.config.group +
                (req.body.reqId || common.createRandId())
            this[
                id
            ] = { res }//TODO .push instead?
            res.dmm = { outputID: id }
            utils.markSessionActive(id)
            res.dmm.deleteSession = deleteSession
            if (req.query.streamMode && !answered()) {
                res.send({ id })
                responseSent = true
            }
            //res.send(id)
            let result = await service.parseData(sourceData, map, decodeOptions, dataModel, req.body.config, res, id)
            if (process.dataModelMapper.setupError && !answered()) {
                res.status(404).send(process.dataModelMapper.setupError + ".\nMaybe the files name you specified are not correct.")
                responseSent = true
            }
            // In streamMode the answer ({ id }) is already gone, so the block above does nothing: the session was never
            // closed and stayed "starting" in GET /reportSync, the client polling until its own timeout (30 min for the
            // Source-Connector). Ending it with the error makes /reportSync answer completed / error at once.
            if (process.dataModelMapper.setupError && !res.dmm.sessionClosed)
                deleteSession(process.dataModelMapper.setupError)
        }
        catch (error) {
            //TODO here should be catched errors from process.js too. Actually there is a workaround in process.js with res.status(500) but it should be fixed properly. The error was genereted from mapHandler
            logger.error(error)
            if (error.response) {
                logger.error(error.response.data)
                logger.error(error.request)
                if (!answered()) {
                    res.status(error.response.status).send(error.response.data)
                    responseSent = true
                }
            }
            else if (!answered()) {
                res.status(400).send(error.toString() == "[object Object]" ? error : error.toString())
                responseSent = true
            }
            // e.g. the dataset download failing (404 from Eurostat): with streamMode the session was left "starting"
            // forever in GET /reportSync. Closed here with the error (after the answer above, so nothing is sent twice).
            if (res.dmm?.deleteSession && !res.dmm.sessionClosed)
                try {
                    res.dmm.deleteSession(error.response ? new Error(`${error.message}: ${error.config?.url}`) : error)
                } catch (closeError) {
                    logger.error(closeError)
                }
        }
        process.dataModelMapper.setupError = null
        logger.info("controller.parse end");
    },

    checkMaximumSpaceOverflow: async (req, res) => {
        if (!globalConfig.manualCheckMaximumSpaceOverflow) {
            await utils.checkMaximumSpaceOverflow()
            res.send({ message: "Maximum space overflow checked" })
        }
        else
            res.status(400).send("Manual check of maximum space overflow is not enabled, so this endpoint cannot be used")
    },

    getSessions: (req, res) => {
        let sessions = []
        for (let key in this)
            if (this[key]?.res)
                sessions.push(key)
        res.send(sessions)
    },

    getOutput: async (req, res) => {
        logger.debug("getOutput called with query: ", req.query)
        req.query.index = req.query.index * 1
        try {
            if (req.query.id === "undefined" && req.query.lastId === "undefined" || !req.query.id)
                return res.status(400).send("id and lastId query parameters are required")
            logger.debug("Fetching output for session ", req.query.id, " with lastId ", req.query.lastId)
            // A part is readable only once it is completely written (partsWritten is set after insertMany / writeFileSync).
            // Read while being written, MongoDB gave the rows inserted so far (64 of 500), the client acknowledged them
            // as a whole part and from then on its feedback ran one part ahead of the mapper (waitForFeedback no longer
            // held anything back); the filesystem could give a truncated JSON. Ended sessions have all their parts.
            const runningConfig = this[req.query.id]?.res?.dmm?.config
            if (runningConfig && req.query.index + 1 > Number(runningConfig.partsWritten || 0))
                return res.send([])
            if (req.query.lastId != "undefined" || req.query.index === 0 || !globalConfig.sessionLocation.mongo)
                if (globalConfig.sessionLocation.mongo)
                    return res.send(await service.getOutput(req.query.id, req.query.lastId, parseInt(req.query.index)))
                else if (globalConfig.sessionLocation.filesystem)
                    if (fs.existsSync("./output/" + req.query.id + "/")) {
                        logger.debug("Output directory exists for session ", req.query.id, ", checking for files...")
                        const files = fs.readdirSync("./output/" + req.query.id + "/");
                        logger.debug("Files found: ", files)
                        logger.debug("Looking for file with index ", req.query.index + 1)
                        if (files.length > 0 && files.includes((req.query.index + 1) + ".json")) {
                            logger.debug("Output file found for session ", req.query.id, " with index ", req.query.index + 1, ", reading file...")
                            output = fs.readFileSync("./output/" + req.query.id + "/" + (req.query.index + 1) + ".json", 'utf-8')
                            jsonOutput = JSON.parse(output)//);
                            // no deletion here: a part read but not yet stored by the client must stay whole until
                            // its feedback (config.deleteAckedParts, utils/streamFeedback.js)
                            return res.send(jsonOutput)
                        }
                        else
                            return res.send([])
                    }
                    else
                        return res.send([])
                else
                    return res.send([])
            else
                return res.send([])
        }
        catch (error) {
            logger.error(error)
            return res.status(500).send(error.toString() == "[object Object]" ? error : error.toString())
        }
    },

    getSession: async (req, res) => {
        if (req.query.id === "undefined" || !req.query.id)
            return res.status(400).send("id is required")
        let session = this[req.query.id]?.res.dmm
        if (!session) {
            //    res.send({ data: "No data" })
            //else
            let output, jsonOutput //JSON.parse(await new Promise(function (resolve, reject) {
            if (globalConfig.sessionLocation.mongo)
                return res.send(await service.getSession(req.query.id))
            else if (globalConfig.sessionLocation.filesystem)
                try {
                    //resolve(
                    if (fs.existsSync("./output/output" + req.query.id + ".json")) {
                        output = fs.readFileSync("./output/output" + req.query.id + ".json", 'utf-8')
                        jsonOutput = JSON.parse(output)//);
                    }
                }
                catch (error) {
                    logger.error(error)
                    //    reject(error)
                }
            else
                return res.send([])
            //}))
            logger.info(output)
            if (jsonOutput || output)
                res.send(jsonOutput || output)
            else
                res.send([])
            //res.send({ data: "No data" }) 
        }
        else
            res.send(session)
    },

    // State of a session: running (completed: false, totals "?"), ended (completed: true, status done|error, final
    // report), or unknown id ({ data: "No data" }, as before: never existed, expired, or the mapper was restarted).
    // parts = output parts written so far (./output/<id>/<n>.json or the output collection).
    getReportSync: async (req, res) => {
        const session = this[req.query.id]
        const config = session?.res.dmm.config
        const ended = endedSessions.get(req.query.id)
        if (!session && ended)
            return res.send({
                completed: true,
                status: ended.status,
                error: ended.error,
                parts: ended.parts,
                MAPPING_REPORT: ended.MAPPING_REPORT
            })
        if (!session)
            return res.send({ data: "No data" })
        if (!config) // registered, still downloading / setting up
            return res.send({
                completed: false,
                status: "starting",
                parts: 0,
                MAPPING_REPORT: buildMappingReport(null, false)
            })
        res.send({
                completed: false,
                status: "running",
                parts: config.partsWritten || 0,
                MAPPING_REPORT: buildMappingReport(config, false),
                ORION_REPORT: utils.isOrionWriterActive() ? {
                    "Object written to Orion Context Broker": config.orionWrittenCount.toString() + '/' + config.validCount.toString(),
                    "Object NOT written to Orion Context Broker": config.orionUnWrittenCount.toString() + '/' + config.validCount.toString(),
                    "Object SKIPPED": config.orionSkippedCount.toString() + '/' + config.validCount.toString(),
                    details: config.orionWriter.details
                } : "Orion writer not enabled"
            }) //[this[req.query.id].res.dmm.outputFile.length -1]})
        //res.send({id:this[req.query.id].res.dmm.outputFile}) //[this[req.query.id].res.dmm.outputFile.length -1]})
    },

    getReport: async (req, res) => {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        let end = false
        req.on("close", () => { end = true }) // the GUI closed the EventSource: stop polling the session
        while (!end) {
            await common.sleep(1000, "Report")
            //const intervalId = setInterval(() => {

            const ended = endedSessions.get(req.query.id)
            if (!this[req.query.id] && ended?.status === "error") {
                // the session file is not written when the mapping fails: without this the GUI got "Strange, no data"
                res.write(`data: ${JSON.stringify({ message: { error: ended.error, MAPPING_REPORT: ended.MAPPING_REPORT } })}\n\n`)
                res.write(`data: ${JSON.stringify({ close: "now closing" })}\n\n`)
                res.end()
                end = true
            }
            else if (!this[req.query.id]) {
                let output, jsonOutput //JSON.parse(await new Promise(function (resolve, reject) {
                const sessionFile = "./output/output" + req.query.id + ".json"
                try {
                    //resolve(
                    // the file is there only with sessionLocation.filesystem: read it only then, MongoDB below otherwise
                    if (!globalConfig.sessionLocation?.mongo || fs.existsSync(sessionFile)) {
                        output = fs.readFileSync(sessionFile, 'utf-8')
                        jsonOutput = JSON.parse(output)//);
                    }
                    else
                        jsonOutput = { outputFile: await outputFromMongoSession(req.query.id) }
                }
                catch (error) {
                    logger.error(error)
                    //    reject(error)
                }
                //}))
                logger.trace(output)
                //if (jsonOutput || output)
                // jsonOutput?.outputFile: after the catch above jsonOutput is undefined (missing
                // file, or content that is not JSON), and the || fallback never got a chance
                // because the dereference threw first, taking the whole SSE handler down.
                res.write(`data: ${JSON.stringify({ message: (jsonOutput?.outputFile || output || "Strange, no data") })}\n\n`)
                res.write(`data: ${JSON.stringify({ close: "now closing" })}\n\n`)
                //res.write(JSON.stringify(jsonOutput.outputFile) || output)
                //else
                //    res.write(JSON.stringify({ data: "Strange, no data" }))
                res.end()
                end = true
                logger.info("res end")
                //clearInterval(intervalId);
            }
            else {
                let config = this[req.query.id]?.res.dmm.config
                if (!config) // still downloading / setting up
                    // It was written without the "data: " field and the blank line that end an SSE event: the
                    // EventSource glued it to the next event, which it then could not recognize either, and the
                    // GUI lost the final output of any mapping whose source took more than a second to arrive.
                    res.write(`data: ${JSON.stringify({ message: { status: "starting", MAPPING_REPORT: buildMappingReport(null, false) } })}\n\n`)
                else {
                    let message = {
                        MAPPING_REPORT: buildMappingReport(config, false),
                        ORION_REPORT: utils.isOrionWriterActive() ? {
                            "Object written to Orion Context Broker": config.orionWrittenCount.toString() + '/' + config.validCount.toString(),
                            "Object NOT written to Orion Context Broker": config.orionUnWrittenCount.toString() + '/' + config.validCount.toString(),
                            "Object SKIPPED": config.orionSkippedCount.toString() + '/' + config.validCount.toString(),
                            details: config.orionWriter.details
                        } : "Orion writer not enabled"
                    }
                    res.write(`data: ${JSON.stringify({ message })}\n\n`)
                }
            }
        }
        //}, 1000); // Eseguito ogni 1 secondo
    },

    mapData: async (req, res) => {

        let responseSent = false
        // answered already: by this handler, or by the mapping itself (utils/process.js answers some errors, e.g. a
        // wrong targetDataModel, on res directly). Sending again threw ERR_HTTP_HEADERS_SENT out of the handler, an
        // unhandled rejection that stopped the whole mapper.
        const answered = () => responseSent || res.headersSent
        while (process.dataModelMapper?.lockMapping)
            await common.sleep(100, "mapData waiting for lock")

        if (globalConfig.forceInitAfterMapping) {
            await waiting("map")
            process.dataModelMapper.map = "busy"
        }
        logger.debug({ body: req.body })
        let { sourceData, map, decodeOptions, dataModel } = utils.bodyMapper(req.body, req.query)
        const emitter = new EventEmitter();
        emitter.on('message', (message) => {
            if (message == "delete") {
                logger.info("Deleting session ", id)
                //this[id] = null
                if (!req.query.streamMode && !answered()) {
                    try {
                        sendOutputWithCount(res, outputForResponse(res, req.body.config))
                    } catch (error) { // a throw here would end up swallowed upstream and leave the client hanging
                        logger.error(error)
                        if (!res.headersSent)
                            res.status(500).send(error.toString())
                    }
                    responseSent = true
                }
                /*Session.insertMany({ sessionId: id }).then(result => {
                    logger.log('session inserted');
                }).catch(err => {
                    logger.error(err);
                });*/
                delete this[id]
                logger.info(message, " ", id)
            }
            else if (message.toString().startsWith("error")) {
                logger.info("error")
                delete this[id]
                if (!answered()) {
                    res.status(res.dmm?.errorStatus || 500).send(message.toString().substring(5))
                    responseSent = true
                }
                logger.info(message, " ", id)
            }
            else {
                logger.info("Not recognized message for session ", id, ": ", message)
                //this[id] = null
                if (!answered()) {
                    sendOutputWithCount(res, outputForResponse(res, req.body.config))
                    responseSent = true
                }
                else
                    logger.error("Session ", id, ": message after the answer, not sent: ", message)
                delete this[id]
                logger.info(message, " ", id)
            }
        });
        emitter.on('error', (error) => {
            logger.error("Error in mapping process for session ", id, ": ", error)
            logger.error(error)
            if (error.response) {
                logger.error(error.response.data)
                logger.error(error.request)
                if (!req.query.streamMode && !answered()) { // was `if (responseSent)`: answered only when it could not
                    res.status(error.response.status).send(error.response.data)
                    responseSent = true
                }
            }
            else if (!answered()) {
                res.status(400).send(error.toString() == "[object Object]" ? error : error.toString())
                responseSent = true
            }
        })
        let id
        try {
            function deleteSession(error) {
                logger.info("Emitting delete for session ", id)
                rememberEndedSession(id, res.dmm?.config, error)
                res.dmm.sessionClosed = true
                utils.markSessionEnded(id)
                process.dataModelMapper.map = undefined
                process.dataModelMapper.resetConfig = undefined
                if (error) {
                    // an error of the request (a sheet not in the Excel file, a file that is not Excel...): its status
                    res.dmm.errorStatus = requestErrorStatus(error)
                    emitter.emit('message', "error" + errorText(error))
                }
                else
                    emitter.emit('message', "delete");
            }
            id = req.body.config.group +
                (req.body.reqId || common.createRandId())
            this[
                id
            ] = { res }//TODO .push instead?
            res.dmm = { outputID: id }
            utils.markSessionActive(id)
            res.dmm.deleteSession = deleteSession
            if (req.query.streamMode && !answered()) {
                res.send({ id })
                responseSent = true
            }
            //res.send(id)
            let result = await service.mapData(sourceData, map, decodeOptions, dataModel, req.body.config, res, id)
            if (process.dataModelMapper.setupError && !answered()) {
                res.status(404).send(process.dataModelMapper.setupError + ".\nMaybe the files name you specified are not correct.")
                responseSent = true
            }
            // In streamMode the answer ({ id }) is already gone, so the block above does nothing: the session was never
            // closed and stayed "starting" in GET /reportSync, the client polling until its own timeout (30 min for the
            // Source-Connector). Ending it with the error makes /reportSync answer completed / error at once.
            if (process.dataModelMapper.setupError && !res.dmm.sessionClosed)
                deleteSession(process.dataModelMapper.setupError)
        }
        catch (error) {
            //TODO here should be catched errors from process.js too. Actually there is a workaround in process.js with res.status(500) but it should be fixed properly. The error was genereted from mapHandler
            logger.error(error)
            if (error.response) {
                logger.error(error.response.data)
                logger.error(error.request)
                if (!answered()) {
                    res.status(error.response.status).send(error.response.data)
                    responseSent = true
                }
            }
            else if (!answered()) {
                res.status(400).send(error.toString() == "[object Object]" ? error : error.toString())
                responseSent = true
            }
            // e.g. the dataset download failing (404 from Eurostat): with streamMode the session was left "starting"
            // forever in GET /reportSync. Closed here with the error (after the answer above, so nothing is sent twice).
            if (res.dmm?.deleteSession && !res.dmm.sessionClosed)
                try {
                    res.dmm.deleteSession(error.response ? new Error(`${error.message}: ${error.config?.url}`) : error)
                } catch (closeError) {
                    logger.error(closeError)
                }
        }
        process.dataModelMapper.setupError = null
        logger.info("controller.mapData end");
    },

    getSources: async (req, res) => {

        logger.info("Get sources")
        try {
            res.send(await service.getAllSources(req.query.bucketName || req.body.bucketName, req.body.prefix, req.query.format))
        }
        catch (error) {
            logger.error(error)
            res.status(400).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    getSourcesFromDB: async (req, res) => {

        try {
            res.send(await service.getSourcesFromDB(req.body.prefix))
        }
        catch (error) {
            logger.error(error)
            res.status(500).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    version: async (req, res) => {
        try {
            res.send(await service.getVersion())
        }
        catch (error) {
            logger.error(error)

            res.status(500).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    getSourcesFromMinio: async (req, res) => {

        try {
            res.send(await service.getMinioObjects(req.params.bucketName || req.query.bucketName, req.body.prefix, req.query.format, []))
        }
        catch (error) {
            logger.error(error)

            res.status(400).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    getMaps: async (req, res) => {

        try {
            res.send(await service.getMaps(req.body.prefix))
        }
        catch (error) {
            logger.error(error)

            res.status(400).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    getDataModels: async (req, res) => {

        try {
            res.send(await service.getDataModels(req.body.prefix))
        }
        catch (error) {
            logger.error(error)

            res.status(400).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    getSource: async (req, res) => {
        const { id, name, mapRef } = req.query

        try {
            res.send(await service.getSource(id, name, mapRef, req.body.prefix))
        }
        catch (error) {
            logger.error(error)

            res.status(error.code || 400).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    getMap: async (req, res) => {
        const { id, name, description } = req.query

        try {
            res.send(await service.getMap(id, name, description, req.body.prefix))
        }
        catch (error) {
            logger.error(error)

            res.status(error.code || 400).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    getConfig: async (req, res) => {

        try {
            res.send(await service.getConfig())
        }
        catch (error) {
            logger.error(error)

            res.status(400).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    getDataModel: async (req, res) => {
        const { id, name, mapRef } = req.query

        try {
            res.send(await service.getDataModel(id, name, mapRef, req.body.prefix))
        }
        catch (error) {
            logger.error(error)

            res.status(error.code || 400).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    insertSource: async (req, res) => {

        await waiting("crud")

        process.dataModelMapper.crud = "busy"

        try {
            res.send(await service.insertSource(req.body.name, req.body.id, req.body.source, req.body.path, req.body.mapRef, req.body.bucketName, req.body.prefix))
            logger.info("Source inserted");
        }
        catch (error) {
            logger.error(error)

            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        process.dataModelMapper.crud =
            process.dataModelMapper.resetConfig = undefined
    },

    insertMap: async (req, res) => {

        await waiting("crud")

        process.dataModelMapper.crud = "busy"
        try {
            res.send(await service.insertMap(req.body.name, req.body.id, req.body.map, req.body.dataModel, req.body.status, req.body.description,
                req.body.sourceData, req.body.sourceDataMinio, req.body.sourceDataID, req.body.sourceDataIn, req.body.sourceDataURL, req.body.dataModelIn, req.body.dataModelID, req.body.dataModelURL,
                requestPayload(req).config, req.body.sourceDataType, req.body.path, req.body.bucketName, req.body.prefix))
            logger.info("Map inserted");
        }
        catch (error) {
            logger.error(error)

            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        process.dataModelMapper.crud =
            process.dataModelMapper.resetConfig = undefined
    },

    insertDataModel: async (req, res) => {

        await waiting("crud")

        process.dataModelMapper.crud = "busy"
        try {
            res.send(await service.insertDataModel(req.body.name, req.body.id, req.body.dataModel, req.body.mapRef, req.body.bucketName, req.body.prefix))
            logger.info("Model inserted");
        }
        catch (error) {
            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
            logger.error(error.toString() == "[object Object]" ? error : error.toString())
        }
        process.dataModelMapper.crud =
            process.dataModelMapper.resetConfig = undefined
    },

    modifySource: async (req, res) => {

        await waiting("crud")

        process.dataModelMapper.crud = "busy"
        try {
            res.send(await service.modifySource(req.body.name, req.body.id, req.body.source, req.body.path, req.body.mapRef, req.body.bucketName, req.body.prefix, req.body._id))
            logger.info("Source modified");
        }
        catch (error) {
            logger.error(error)

            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        process.dataModelMapper.crud =
            process.dataModelMapper.resetConfig = undefined
    },

    assignSource: async (req, res) => {

        await waiting("crud")

        process.dataModelMapper.crud = "busy"
        try {
            res.send(await service.assignSource(req.body.sourceDataID, req.body.mapRef))
            logger.info("Source assigned");
        }
        catch (error) {
            logger.error(error)

            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        process.dataModelMapper.crud =
            process.dataModelMapper.resetConfig = undefined
    },

    assignSchema: async (req, res) => {

        await waiting("crud")

        process.dataModelMapper.crud = "busy"
        try {
            res.send(await service.assignSchema(req.body.dataModelID, req.body.mapRef))
            logger.info("Schema assigned");
        }
        catch (error) {
            logger.error(error)

            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        process.dataModelMapper.crud =
            process.dataModelMapper.resetConfig = undefined
    },

    deAssignSource: async (req, res) => {

        await waiting("crud")

        process.dataModelMapper.crud = "busy"
        try {
            res.send(await service.deAssignSource(req.body.sourceDataID, req.body.mapRef))
            logger.info("Source deassigned");
        }
        catch (error) {
            logger.error(error)

            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        process.dataModelMapper.crud =
            process.dataModelMapper.resetConfig = undefined
    },

    deAssignSchema: async (req, res) => {

        await waiting("crud")

        process.dataModelMapper.crud = "busy"
        try {
            res.send(await service.deAssignSchema(req.body.dataModelID, req.body.mapRef))
            logger.info("Schema deassigned");
        }
        catch (error) {
            logger.error(error)

            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        process.dataModelMapper.crud =
            process.dataModelMapper.resetConfig = undefined
    },

    modifyMap: async (req, res) => {

        await waiting("crud")

        process.dataModelMapper.crud = "busy"
        try {
            res.send(await service.modifyMap(req.body.name, req.body.id, req.body.map, req.body.dataModel, req.body.status, req.body.description,
                req.body.sourceData, req.body.sourceDataMinio, req.body.sourceDataID, req.body.sourceDataIn, req.body.sourceDataURL, req.body.dataModelIn, req.body.dataModelID, req.body.dataModelURL,
                requestPayload(req).config, req.body.sourceDataType, req.body.path, req.body.bucketName, req.body.prefix))
            logger.info("Map modified");
        }
        catch (error) {
            logger.error(error)

            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        process.dataModelMapper.crud =
            process.dataModelMapper.resetConfig = undefined
    },

    modifyDataModel: async (req, res) => {

        await waiting("crud")

        process.dataModelMapper.crud = "busy"
        try {
            res.send(await service.modifyDataModel(req.body.name, req.body.id, req.body.dataModel, req.body.mapRef, req.body.bucketName, req.body.prefix, req.body._id))
            logger.info("Schema modified");
        }
        catch (error) {
            logger.error(error)

            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        process.dataModelMapper.crud =
            process.dataModelMapper.resetConfig = undefined
    },

    // a source / data model of the user shared with the other users, or not any more: PUT /source/share, /dataModel/share
    shareSource: async (req, res) => {
        try {
            res.send(await service.shareRecord(Source, "sourceDataID", "source", req.body._id, req.body.shared, req.body.prefix))
        }
        catch (error) {
            logger.error(error)
            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
    },

    shareDataModel: async (req, res) => {
        try {
            res.send(await service.shareRecord(DataModel, "dataModelID", "data model", req.body._id, req.body.shared, req.body.prefix))
        }
        catch (error) {
            logger.error(error)
            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
    },

    // a mapper record uses a source / data model (standalone, or of another mapper record): PUT /map/source, /map/dataModel
    useSource: async (req, res) => {
        await waiting("crud")
        process.dataModelMapper.crud = "busy"
        try {
            res.send(await service.useSource(req.body.mapRef, req.body.sourceDataID, req.body.prefix, req.body.bucketName))
        }
        catch (error) {
            logger.error(error)
            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        process.dataModelMapper.crud =
            process.dataModelMapper.resetConfig = undefined
    },

    useDataModel: async (req, res) => {
        await waiting("crud")
        process.dataModelMapper.crud = "busy"
        try {
            res.send(await service.useDataModel(req.body.mapRef, req.body.dataModelID, req.body.prefix, req.body.bucketName))
        }
        catch (error) {
            logger.error(error)
            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        process.dataModelMapper.crud =
            process.dataModelMapper.resetConfig = undefined
    },

    deleteSource: async (req, res) => {
        const { id, name } = req.query
        await waiting("crud")

        process.dataModelMapper.crud = "busy"
        try { res.send(await service.deleteSource(id, name, req.body.prefix)) }
        catch (error) { res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString()) }
        process.dataModelMapper.crud =
            process.dataModelMapper.resetConfig = undefined
    },

    deleteMap: async (req, res) => {
        const { id, name } = req.query
        await waiting("crud")

        process.dataModelMapper.crud = "busy"
        try {
            res.send(await service.deleteMap(id || req.params.id, name, req.body.prefix, req.body.bucketName))
        }
        catch (error) {
            logger.error(error)

            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        process.dataModelMapper.crud =
            process.dataModelMapper.resetConfig = undefined
    },

    deleteDataModel: async (req, res) => {
        const { id, name } = req.query
        await waiting("crud")

        process.dataModelMapper.crud = "busy"
        try {
            res.send(await service.deleteDataModel(id, name, req.body.prefix))
        }
        catch (error) {
            res.status(crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        process.dataModelMapper.crud =
            process.dataModelMapper.resetConfig = undefined
    },

    excelPreview: async (req, res) => {
        const { sourceData, sourceDataURL, sourceDataID, sheet, rows } = req.body
        try {
            res.send(await service.excelPreview(sourceData, sourceDataURL, sourceDataID, sheet, rows))
        }
        catch (error) {
            logger.error(error)
            res.status(requestErrorStatus(error) || crudStatus(error)).send(error.toString() == "[object Object]" ? error : error.toString())
        }
    },

    dereferenceSchema: async (req, res) => {


        // the body is the payload: without the configuration, user and bucket added by auth (they leaked into the
        // schema returned, and from there into the schemas saved)

        try {
            res.send(await service.dereferenceSchema(requestPayload(req)))
        }
        catch (error) {
            logger.error(error)

            res.status(400).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    cleanSchema: async (req, res) => {


        // the body is the payload: without the configuration, user and bucket added by auth (they leaked into the
        // schema returned, and from there into the schemas saved)

        try {
            res.send(await service.dataModelDeClean(requestPayload(req)))
        }

        catch (error) {
            logger.error(error)

            res.status(400).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    buildGeoJson: async (req, res) => {


        // the body is the payload: without the configuration, user and bucket added by auth (they leaked into the
        // schema returned, and from there into the schemas saved)

        try {
            res.send(await service.buildGeoJson(requestPayload(req)))
        }

        catch (error) {
            logger.error(error)

            res.status(400).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },


    minioCreateBucket: async (req, res) => {

        try {
            res.send(await service.minioCreateBucket(req.params.bucketName))
        }
        catch (error) {
            let errorStatusCode
            logger.error(error)

            if (error.code == "BucketAlreadyOwnedByYou" || error.name == "InvalidBucketNameError")
                errorStatusCode = 400
            else
                errorStatusCode = 500
            if (error.name == "InvalidBucketNameError")
                error.details = "Use lower a case bucket name"
            res.status(errorStatusCode).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    minioGetObject: async (req, res) => {

        try {
            res.send(await service.minioGetObject(req.params.bucketName, req.params.objectName, req.query.format))
        }
        catch (error) {
            let errorStatusCode
            logger.error(error)

            if (error.code == "NoSuchKey")
                errorStatusCode = 400
            else
                errorStatusCode = 500
            res.status(errorStatusCode).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    minioListObjects: async (req, res) => {

        try {
            res.send(await service.minioListObjects(req.params.bucketName || req.query.bucketName))
        }
        catch (error) {
            logger.error(error)

            res.status(500).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    minioGetBuckets: async (req, res) => {

        try {
            res.send(await service.minioGetBuckets())
        }
        catch (error) {
            logger.error(error)

            res.status(500).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    minioSubscribe: async (req, res) => {

        try {
            res.send(await service.minioSubscribe(req.params.bucketName))
        }
        catch (error) {
            logger.error(error)

            res.status(500).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    minioInsertObject: async (req, res) => {
        logger.info("Insert object in minio")

        try {
            let result = await service.minioInsertObject(req.body.pilot.toLowerCase(), req.query.email + "/PRIVATE GENERIC Data/" + req.query.fileName, req.file || req.body.file, req.query.scope)
            logger.debug(result)
            res.send({ id: req.query.email, fileName: req.query.fileName, etag: result.etag, path: result.objectName, bucketName: result.bucketName })
            //res.send(await service.minioInsertObject(req.body.pilot.toLowerCase(), req.query.email + "/PRIVATE GENERIC Data/" + req.query.fileName, req.body.file))
            //res.send(await service.minioInsertObject(req.body.pilot, req.params.objectName, req.body))
            //res.send(await service.minioInsertObject(req.params.bucketName, req.params.objectName, req.body))
        }
        catch (error) {
            let errorStatusCode
            logger.error(error)

            if (error.message == 'third argument should be of type "stream.Readable" or "Buffer" or "string"')
                errorStatusCode = 400
            else
                errorStatusCode = 500
            res.status(errorStatusCode).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    getToken: async (req, res) => {
        try {
            res.send(req.headers.authorization.split(' ')[1])
        }
        catch (error) {
            logger.error(error)

            res.status(500).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    },

    getLogs: async (req, res) => {
        try {
            res.send(await service.getLogs(req.query.from, req.query.to))
        }
        catch (error) {
            logger.error(error)

            res.status(500).send(error.toString() == "[object Object]" ? error : error.toString())
        }
        //process.dataModelMapper.resetConfig = undefined
    }
};