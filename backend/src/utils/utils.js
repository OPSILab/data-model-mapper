/*******************************************************************************
 * Data Model Mapper
 *  Copyright (C) 2019 Engineering Ingegneria Informatica S.p.A.
 *  
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * at your option) any later version.
 *  
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.
 *  
 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 ******************************************************************************/

const config = require('../../config');
const base64 = require('./encoders/base64');
const path = require('path');
const pathParse = require('parse-filepath');
const isValidPath = require("is-valid-path");
const isFileStream = require('is-file-stream');
const extensionPattern = /\.[0-9a-z]+$/i;
const httpPattern = /http:\/\//g;
const filenameFromPathPattern = /^(.:)?\\(.+\\)*(.+)\.(.+)$/;
const { isMinioWriterActive, sleep, createRandId, finish } = require('./common')
const minioWriter = isMinioWriterActive() ? require("../writers/minioWriter") : null
const log = require('./logger')
const { Logger } = log
const logger = require('percocologger')
const fs = require("fs");
const Session = require('../server/api/models/session');
const Output = require('../server/api/models/output.js')
const mongoose = require("mongoose");
const { JsonStreamStringify } = require('json-stream-stringify').default || require('json-stream-stringify');

/* JSON.stringify that survives circular references, replacing a repeated object with
 * "[Circular]" instead of throwing. Used for the session file: res.dmm carries config, source
 * and promises, so cycles are possible and a throw there would leave the file unwritten.
 * For very large sessions the memory-friendlier route is the already-imported
 * JsonStreamStringify, streaming straight into a write stream.
 */
function safeStringify(value) {
    const seen = new WeakSet();
    return JSON.stringify(value, (key, val) => {
        if (val !== null && typeof val === 'object') {
            if (seen.has(val))
                return "[Circular]";
            seen.add(val);
        }
        return val;
    });
}

function readDirRecursive(dir) {
    let results = [];
    let entries
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    }
    catch (error) {
        logger.error(`Error reading directory ${dir}:`, error)
        fs.mkdirSync(dir, { recursive: true });
        return results
    }

    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        logger.debug(entry.name)
        if (entry.isDirectory()) {
            results.push({ folder: fullPath });
            results = results.concat(readDirRecursive(fullPath));
        } else {
            results.push(fullPath);
        }
    }

    return results;
}

function pathIsOutput(path) {
    logger.debug(`Checking if path ${path} is an output path...`)
    logger.debug(
        path.substring(path.lastIndexOf("/") + 1, path.lastIndexOf(".")),
        parseInt(path.substring(path.lastIndexOf("/") + 1, path.lastIndexOf("."))),
        isNaN(parseInt(path.substring(path.lastIndexOf("/") + 1, path.lastIndexOf("."))))
    )
    return !isNaN(parseInt(path.substring(path.lastIndexOf("/") + 1, path.lastIndexOf("."))))
}
/* The fileWriter output must never be treated as a session. The guards used to compare against
 * the literal "./output/results.json" (note the stray "s": the real name comes from
 * config.fileWriter.filePath, "./output/result.json"), while the earlier filter compared against
 * the Windows form "output\\result.json". On Linux/Docker the path uses forward slashes, so the
 * filter missed it, the misspelled guards did not protect it, and the file got deleted as an
 * orphan session. Compare the basename instead, so it holds on every platform.
 */
function isFileWriterOutput(p) {
    if (typeof p !== 'string') return false;
    const base = p.replaceAll("\\", "/").split("/").pop();
    const writerBase = String(config.fileWriter?.filePath || "./output/result.json")
        .replaceAll("\\", "/").split("/").pop();
    return base === writerBase;
}

/* Whether an output folder exists depends on the FLOW, not on the amount of data:
 *   - sdmx / json-stat always write ./output/<id>/N.json, even for a single small batch;
 *   - csv / json / geojson never write one, however large the mapping, and store everything
 *     inline in ./output/output<id>.json.
 * So "no folder" cannot mean "orphan". A session that carries its own outputFile is
 * self-sufficient and must be kept; only a session with neither its own data nor a folder is a
 * real orphan, i.e. one whose folder the size-based cleanup has removed.
 * (The two flows ought to agree on when to split. Deliberately deferred: see docs.)
 */
function sessionIsSelfContained(sessionPath) {
    try {
        const parsed = JSON.parse(fs.readFileSync(sessionPath, 'utf8'));
        return hasOwnOutputRows(parsed?.outputFile, parsed?.outputID);
    } catch (error) {
        logger.debug(`Could not inspect session ${sessionPath}, treating it as not self-contained: ${error.message}`);
        return false;
    }
}

/* "Carries its own output" means at least one real row. outputFile.length > 0 was not enough: the SDMX /
 * json-stat flows leave in it only the { id } placeholder returned by the decoder and/or the final report, so
 * their sessions looked self-contained and survived forever once their parts were gone (empty folder or
 * collection). Error entries ({ error, tips }) are content returned to the user, so they count as rows.
 */
function hasOwnOutputRows(outputFile, sessionId) {
    if (!Array.isArray(outputFile))
        return false;
    return outputFile.some(o => o && typeof o === 'object' && Object.keys(o).length > 0
        && !o.MAPPING_REPORT && !o.ORION_REPORT
        && !(Object.keys(o).length === 1 && o.id !== undefined && o.id == sessionId));
}

/* Sessions still running. The controller registers them when they start and releases them in deleteSession.
 * Until its end a streamed session has parts on disk / in its collection but no session file or document yet,
 * so for the cleanup it looked like an orphan output: a mapping ending (or the manual endpoint) while another
 * one was streaming removed the parts the client had not read yet. ignoringOutputId only covered the session
 * being finalized. Entries older than ACTIVE_SESSION_TTL are dropped, so a session that crashed without
 * reaching deleteSession does not stay protected forever.
 */
const activeSessions = new Map()
const ACTIVE_SESSION_TTL = 24 * 60 * 60 * 1000

function markSessionActive(id) {
    if (id)
        activeSessions.set(String(id), Date.now())
}

function markSessionEnded(id) {
    activeSessions.delete(String(id))
}

function protectedSessionIds(ignoringOutputId) {
    const now = Date.now()
    for (const [id, startedAt] of activeSessions)
        if (now - startedAt > ACTIVE_SESSION_TTL)
            activeSessions.delete(id)
    const ids = [...activeSessions.keys()]
    if (ignoringOutputId)
        ids.push(String(ignoringOutputId))
    return ids
}

function isProtectedSession(id, ignoringOutputId) {
    return id !== undefined && id !== null && protectedSessionIds(ignoringOutputId).includes(String(id))
}

// Same substring test the filesystem sweep already used for ignoringOutputId, extended to the running sessions.
function pathBelongsToProtectedSession(p, ignoringOutputId) {
    return protectedSessionIds(ignoringOutputId).some(id => String(p || "").includes(id))
}

/* Real name of the output collection of a session. Mongoose derives it from the model name "output" + id
 * lowercased (and pluralized when the id ends with a letter), so comparing collection names with
 * "output" + id, or dropping db.output<id>, missed it whenever the id had capitals (the group is the user's
 * e-mail) or a client-supplied reqId ending with a letter.
 * Computed as Mongoose does, without compiling the model: Output(id) creates the collection (autoCreate), so the
 * cleanup recreated, empty, the collections it was checking or had just dropped.
 */
function outputCollectionName(id) {
    const name = "output" + id
    if (mongoose.models[name])
        return mongoose.models[name].collection.collectionName
    const pluralize = mongoose.pluralize()
    return typeof pluralize === "function" ? pluralize(name) : name
}

/* With the driver instead of execSync(mongosh): no dependency on a mongosh binary inside the image, and no
 * shell built from an id that comes from the request (group + reqId). A missing collection is not an error.
 */
async function dropOutputCollection(name) {
    try {
        await mongoose.connection.db.dropCollection(name)
        logger.debug(`Collection ${name} dropped successfully.`)
    } catch (error) {
        if (error?.codeName === 'NamespaceNotFound' || error?.code === 26)
            logger.debug(`Collection ${name} already gone`)
        else
            throw error
    }
}

/* Task: empty output folders go even when their session exists. A folder is empty when it holds no files or
 * only parts already emptied to "[]" by deleteAckedParts (utils/streamFeedback.js). Its session is not touched
 * here: once the folder is gone the sweep below sees a session without outputs and deletes it, unless it
 * carries its own rows (sessionIsSelfContained). Running sessions and the one being finalized are skipped: a
 * streamed session can legitimately be between two parts with everything acknowledged so far.
 */
function outputFolderHasData(folder) {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        if (!entry.isFile())
            return true // unexpected content: keep it
        const file = path.join(folder, entry.name)
        const size = fs.statSync(file).size
        if (size > 64)
            return true
        const content = fs.readFileSync(file, 'utf8').trim()
        if (content !== "" && content !== "[]" && content !== "{}")
            return true
    }
    return false
}

function removeEmptyOutputFolders(ignoringOutputId) {
    let entries
    try {
        entries = fs.readdirSync("./output/", { withFileTypes: true })
    } catch (error) {
        logger.debug(`Cannot list ./output/ for empty folders: ${error.message}`)
        return
    }
    for (const entry of entries) {
        if (!entry.isDirectory())
            continue
        const folder = "./output/" + entry.name
        if (isProtectedSession(entry.name, ignoringOutputId)) {
            logger.debug(`Keeping folder ${folder}: its session is running or being finalized`)
            continue
        }
        try {
            if (!outputFolderHasData(folder)) {
                fs.rmSync(folder, { recursive: true, force: true })
                logger.info(`Empty output folder ${folder} deleted`)
            }
        } catch (error) {
            logger.error(`Could not check or delete output folder ${folder}:`, error)
        }
    }
}

/* Task: sessions whose output collection is empty or missing are deleted, with the empty collection, unless
 * they carry their own rows (csv / json / geojson keep everything inside the session). Runs at every check,
 * not only beyond mongoMaxStorageMB. Empty output collections that no session refers to go as well.
 * Returns the MB freed, to keep the running total honest.
 */
async function removeEmptyMongoOutputs(collections, ignoringOutputId) {
    let freedMB = 0
    const dropped = []
    const byName = new Map(collections.map(coll => [coll.name, coll]))
    const linked = new Set()
    const protectedCollections = new Set(protectedSessionIds(ignoringOutputId).map(outputCollectionName))
    const sessions = await Session.find({}, { sessionId: 1, selfContained: 1, outputCollection: 1 }).lean()
    for (const session of sessions) {
        if (!session.sessionId)
            continue
        const name = session.outputCollection || outputCollectionName(session.sessionId)
        linked.add(name)
        if (isProtectedSession(session.sessionId, ignoringOutputId))
            continue
        const coll = byName.get(name)
        if (coll && coll.stats?.count > 0)
            continue
        let selfContained = session.selfContained
        if (selfContained === undefined) { // stored before the field existed: look inside
            const full = await Session.findOne({ _id: session._id }, { "data.outputFile": 1 }).lean()
            selfContained = hasOwnOutputRows(full?.data?.outputFile, session.sessionId)
        }
        if (selfContained)
            continue
        try {
            if (coll) {
                await dropOutputCollection(name)
                freedMB += coll.storageSize || 0
                byName.delete(name)
                dropped.push(name)
            }
            await Session.deleteOne({ _id: session._id })
            logger.info(`Session ${session.sessionId} deleted: its output collection ${name} is ${coll ? "empty" : "missing"}`)
        } catch (error) {
            logger.error(`Could not delete session ${session.sessionId} with empty output:`, error)
        }
    }
    for (const [name, coll] of byName)
        if (name.startsWith("output") && !linked.has(name) && !protectedCollections.has(name) && coll.stats?.count === 0)
            try {
                await dropOutputCollection(name)
                freedMB += coll.storageSize || 0
                dropped.push(name)
                logger.info(`Empty output collection ${name} not linked to any session dropped`)
            } catch (error) {
                logger.error(`Could not drop empty output collection ${name}:`, error)
            }
    // the caller goes on with the same list: what is gone here must not be dropped and subtracted twice
    for (const name of dropped)
        collections.splice(collections.findIndex(coll => coll.name == name), 1)
    return freedMB
}

/* Task: a session larger than the 16 MB BSON limit. The commit "gestire session > 16MB" moved into the output
 * collection only the SDMX / json-stat parts: csv / json / geojson (and SDMX in full mode, which also keeps
 * every row in res.dmm.outputFile) still put the whole output inside the session document, insertMany failed
 * with a BSON size error and the session was simply not saved.
 * Beyond the limit the rows go into the output collection of the session (the same one the streamed flows use,
 * read with GET /api/output), unless they are already there (SDMX), and the session keeps the report plus
 * outputStoredInCollection / outputCount. Still too big: the heaviest remaining fields are omitted and listed
 * in omittedFields. res.dmm itself is never modified: the synchronous response still needs its outputFile.
 * Top-level selfContained / outputCollection let the cleanup decide without loading the session data.
 */
const SESSION_MAX_BYTES = 16 * 1024 * 1024 - 512 * 1024 // margin for _id, field names and driver overhead

function bsonSize(doc) {
    try {
        return mongoose.mongo.BSON.calculateObjectSize(doc, { ignoreUndefined: true })
    } catch (error) {
        logger.warn(`Cannot measure the session size (${error.message}), treating it as too big`)
        return Infinity
    }
}

async function persistSessionToMongo(outputId, dmm, conf) {
    const outputCollection = outputCollectionName(outputId)
    const doc = (data, selfContained) => ({ sessionId: outputId, outputCollection, selfContained, data })
    if (bsonSize(doc(dmm)) <= SESSION_MAX_BYTES)
        return await Session.insertMany([doc(dmm, hasOwnOutputRows(dmm.outputFile, outputId))])

    logger.warn(`Session ${outputId} exceeds the 16 MB MongoDB document limit: moving its output to ${outputCollection}`)
    const data = { ...dmm }
    const outputFile = Array.isArray(dmm.outputFile) ? dmm.outputFile : []
    const last = outputFile[outputFile.length - 1]
    const report = last?.MAPPING_REPORT || last?.ORION_REPORT ? last : undefined
    const rows = outputFile.filter(o => o && typeof o === 'object' && o !== report
        && !(Object.keys(o).length === 1 && o.id !== undefined && o.id == outputId))
    const OutputModel = Output(outputId)
    let outputCount = await OutputModel.estimatedDocumentCount()
    if (outputCount > 0)
        logger.debug(`Output of session ${outputId} already in ${outputCollection} (${outputCount} documents): not copied again`)
    else {
        const batchSize = Number(conf?.batch || config.batch) || 30000
        for (let i = 0; i < rows.length; i += batchSize)
            await OutputModel.insertMany(rows.slice(i, i + batchSize))
        outputCount = rows.length
    }
    data.outputFile = report ? [report] : []
    data.outputStoredInCollection = true
    data.outputCount = outputCount

    let size = bsonSize(doc(data))
    if (size > SESSION_MAX_BYTES) {
        const keep = ["outputID", "outputFile", "outputStoredInCollection", "outputCount"]
        const candidates = Object.keys(data)
            .filter(key => !keep.includes(key) && data[key] !== undefined && typeof data[key] !== 'function')
            .map(key => ({ key, size: bsonSize({ v: data[key] }) }))
            .sort((a, b) => b.size - a.size)
        data.omittedFields = []
        for (const { key, size: fieldSize } of candidates) {
            if (size <= SESSION_MAX_BYTES)
                break
            data[key] = undefined
            data.omittedFields.push(key)
            size -= fieldSize
            size = bsonSize(doc(data))
        }
        logger.warn(`Session ${outputId} still too big after moving the output: omitted ${data.omittedFields.join(", ")}`)
    }
    if (size > SESSION_MAX_BYTES) { // the report alone is too big (e.g. huge error details)
        logger.warn(`Session ${outputId}: even the report exceeds the limit, saving only the references`)
        return await Session.insertMany([doc({ outputID: dmm.outputID, outputStoredInCollection: true, outputCount, omittedFields: "all" }, false)])
    }
    return await Session.insertMany([doc(data, false)])
}

function folderSizeMB(folder) {
    let bytes = 0
    try {
        for (const entry of fs.readdirSync(folder, { withFileTypes: true }))
            if (entry.isFile())
                bytes += fs.statSync(path.join(folder, entry.name)).size
    } catch (error) {
        return 0
    }
    return bytes / (1024 * 1024)
}

function pathIsSession(path) {
    return isNaN(parseInt(path.substring(path.lastIndexOf("/"), path.lastIndexOf("."))))
}
function getFolderFromOutputPath(path) {
    if (pathIsOutput(path))
        return path.substring(0, path.lastIndexOf("/"))
    else
        throw new Error("Path is not an output path")
}
function getSessionFromOutputPath(path) {
    if (pathIsOutput(path)) {
        let folder = getFolderFromOutputPath(path)
        return getSessionFromOutputFolderPath(folder)
    }
    else
        throw new Error("Path is not an output path")
}

function getFolderFromSession(path) {
    if (pathIsSession(path)) {
        let folder = path.replace("./output/output", "./output/").replace(".json", "")
        return folder
    }
    else
        throw new Error("Path is not a session path")
}

function getSessionFromOutputFolderPath(path) {
    return "./output/" + path.substring(2).split("/").join("") + ".json"
}


async function checkMaximumSpaceOverflow(ignoringOutputId) {

    let collections = await mongoose.connection.db.listCollections().toArray();
    const db = mongoose.connection.db;
    await mongoose.connection.db.admin().command({ fsync: 1 });
    let usedMB = 0 //stats.storageSize;

    collections = await Promise.all(
        collections
            .filter(coll => coll.name.includes("output") || coll.name.includes("session"))
            .map(async coll => {
                const stats = await db.command({ collStats: coll.name, scale: 1024 * 1024 });
                usedMB += stats.storageSize;
                return {
                    name: coll.name,
                    stats,
                    storageSize: stats.storageSize
                };

            })
    );
    logger.debug("Current MongoDB storage size for sessions and outputs: ", usedMB, " MB")
    try {
        usedMB -= await removeEmptyMongoOutputs(collections, ignoringOutputId)
    } catch (error) {
        logger.error("Error while removing sessions with empty MongoDB outputs: ", error)
    }
    const mongoMaxMB = config.mongoMaxStorageMB || 500
    if (usedMB > mongoMaxMB) {
        logger.warn(`MongoDB storage size is ${usedMB} MB, which exceeds the configured maximum of ${mongoMaxMB} MB. Cleaning up sessions...`)
        try {
            let sessions = await Session.find().lean();
            logger.debug(`Found ${sessions.length} sessions in the database.`)
            // Output collections that belong to a session. It used to be rebuilt from
            // data.outputFile[last].MAPPING_REPORT.outputId, which exists only with mappingReport on: with the report
            // off no session matched its collection, and the orphan sweep below dropped every output collection,
            // the one just written included. sessionId is the same id, and is always there.
            const linked = new Set()
            for (const session of sessions) {
                // Without sessionId the filter below becomes {} and deleteOne would remove an
                // ARBITRARY session: Mongoose strips undefined from filters even with strict:false.
                if (!session.sessionId) {
                    logger.warn("Skipping a session document without sessionId: deleting it would match an arbitrary session")
                    continue
                }
                const name = session.outputCollection || outputCollectionName(session.sessionId)
                linked.add(name)
                if (usedMB <= mongoMaxMB)
                    continue // enough freed: keep walking only to complete `linked`
                // Task: an output requested asynchronously can exceed the limit by itself. The session being
                // finalized and the running ones are never removed (the client may not have read them yet):
                // the other sessions are freed instead, and a warning is logged below.
                if (isProtectedSession(session.sessionId, ignoringOutputId)) {
                    logger.debug(`Keeping session ${session.sessionId}: running or being finalized`)
                    continue
                }
                const foundCollection = collections.find(coll => coll.name == name)
                if (foundCollection)
                    try {
                        await dropOutputCollection(name)
                        logger.info(`Dropped collection ${name} of session ${session.sessionId}`)
                        usedMB -= foundCollection.storageSize
                    }
                    catch (error) {
                        logger.error(`Error dropping collection ${name} of session ${session.sessionId}:`, error)
                    }
                const size = (Buffer.byteLength(JSON.stringify(session), "utf8")) / (1024 * 1024); // Convert to MB
                await Session.deleteOne({ _id: session._id });
                usedMB -= size;
            }
            const protectedCollections = new Set(protectedSessionIds(ignoringOutputId).map(outputCollectionName))
            for (const coll of collections.filter(coll => coll.name.startsWith("output"))) {
                if (linked.has(coll.name) || protectedCollections.has(coll.name))
                    continue
                try {
                    await dropOutputCollection(coll.name)
                    usedMB -= coll.storageSize
                    logger.info(`Dropped collection ${coll.name} not linked to any session.`)
                }
                catch (error) {
                    logger.error(`Error dropping collection ${coll.name} not linked to any session:`, error)
                }
            }
        }
        catch (error) {
            logger.error("Error during MongoDB cleanup: ", error)
        }
        if (usedMB > mongoMaxMB) {
            const kept = protectedSessionIds(ignoringOutputId)
                .map(id => collections.find(coll => coll.name == outputCollectionName(id)))
                .filter(Boolean)
                .map(coll => `${coll.name} (${coll.storageSize} MB)`)
            logger.warn(`MongoDB storage is still about ${Math.round(usedMB)} MB, above mongoMaxStorageMB (${mongoMaxMB} MB)` +
                (kept.length ? `: kept the output of running / just finished sessions ${kept.join(", ")}` : ""))
        }
    }
    usedMB = 0
    let cancel = false
    removeEmptyOutputFolders(ignoringOutputId)
    let files = readDirRecursive("./output/")
    logger.debug(files)
    files = files
        .map(file => file != "output\\result.json" ? { file: (file.folder || file), time: fs.statSync("./" + (file.folder || file)).mtime.getTime(), path: "./" + (file.folder || file).replaceAll("\\", "/"), type: (file.folder ? "folder" : "file") } : null)
        .filter(v => { return v != null })
        .sort((a, b) => {
            const aTime = a.time;
            const bTime = b.time;
            return bTime - aTime;
        });
    let sessionedOutputs = {}
    for (const file of files) {
        const filePath = "./" + file.file;
        logger.debug(`Checking file ${filePath} | ${file.path} for cleanup...`)
        if (pathIsOutput(file.path)) {
            logger.debug("Is an output file, looking for session file...")
            logger.debug({ file })
            if (sessionedOutputs[getSessionFromOutputPath(file.path)] === undefined)
                sessionedOutputs[getSessionFromOutputPath(file.path)] = {
                    searchingSessionFound: false,
                    searchingOutputFound: true,
                    folderPath: getFolderFromOutputPath(file.path)
                }
            else
                sessionedOutputs[getSessionFromOutputPath(file.path)].searchingOutputFound = true
        }
        else if (file.type === "folder") {
            logger.debug("Is a folder, looking for session file...")
            logger.debug(file.path)
            if (sessionedOutputs[getSessionFromOutputFolderPath(file.path)] === undefined)
                sessionedOutputs[getSessionFromOutputFolderPath(file.path)] = {
                    searchingSessionFound: false,
                    searchingOutputFound: false,
                    folderPath: file.path
                }
        }
        else {
            logger.debug("Is a session file, looking for session file...")
            logger.debug(filePath)
            logger.debug(file.path)
            if (sessionedOutputs[file.path] === undefined)
                sessionedOutputs[file.path] = {
                    searchingSessionFound: true,
                    searchingOutputFound: false,
                    filePath: file.path
                }
            else
                sessionedOutputs[file.path].searchingSessionFound = true
        }
        let stats
        // The file list is a snapshot taken before the sweep, while cleanup removes whole folders
        // with rmSync(recursive). Siblings of an already-deleted folder are therefore expected to
        // be gone by the time we reach them: a normal outcome, not an error.
        if (!fs.existsSync(file.path)) {
            logger.debug(`Skipping ${file.path}: already removed together with its folder`)
            continue
        }
        try {
            stats = fs.statSync(file.path);
        } catch (error) {
            logger.error(`Error getting stats for file ${file.path}:`, error)
            if (cancel)
                logger.debug(`Maybe file ${file.path} was already deleted, dummy!`)
            continue
        }
        usedMB += stats?.size / (1024 * 1024) || 0;
        if (usedMB > (config.fileMaxStorageMB || 500))
            cancel = true
        if (cancel)
            try {
                let folder //file.path.substring(0, file.path.lastIndexOf("/"))//filePath.substring(0, filePath.lastIndexOf("\\"))
                if (pathIsOutput(file.path))
                    folder = getFolderFromOutputPath(file.path)
                else if (file.type === "folder")
                    folder = file.path
                else
                    folder = getFolderFromSession(file.path)
                if (!pathBelongsToProtectedSession(folder, ignoringOutputId)) {
                    logger.debug(`Deleting file ${file.path} and folder ${folder} for cleanup...`)
                    fs.rmSync(folder, { recursive: true, force: true });
                    logger.info(`File ${file.path} and folder ${folder} deleted.`);

                    let orphanSession //"./output/" + folder.split("/").join("") + ".json"
                    if (pathIsOutput(file.path))
                        orphanSession = getSessionFromOutputPath(file.path)
                    else if (file.type === "folder")
                        orphanSession = getSessionFromOutputFolderPath(file.path)
                    else
                        orphanSession = file.path
                    logger.debug(`Checking for orphan session with id ${orphanSession} linked to deleted file...`)
                    if (fs.existsSync(orphanSession) && !isFileWriterOutput(orphanSession))
                        try {
                            fs.unlinkSync(orphanSession);
                        } catch (error) {
                            logger.error(`Error deleting orphan session file ${orphanSession}:`, error)
                        }
                    else
                        logger.debug(`No orphan session file ${orphanSession} found for deleted file.`)
                }
                //fs.unlinkSync(filePath);
                //logger.info(`File ${file.file} deleted.`);
            } catch (err) {
                logger.error(`Error deleting file ${filePath}:`, err);
            }
    }
    for (let key in sessionedOutputs)
        if (!sessionedOutputs[key].searchingSessionFound) {
            // a running streamed session has its parts but no session file yet: not an orphan
            if (pathBelongsToProtectedSession(sessionedOutputs[key].folderPath, ignoringOutputId)) {
                logger.debug(`Keeping output ${sessionedOutputs[key].folderPath}: its session is running`)
                continue
            }
            logger.warn(`Orphan output detected: ${key}`)
            logger.debug(`Deleting folder ${sessionedOutputs[key].folderPath} for orphan output...`)
            // folderPath is only set for entries first seen as an output file or folder; entries
            // born from a session file carry filePath instead, and rmSync(undefined) throws.
            // force:true already tolerates a path that no longer exists.
            if (sessionedOutputs[key].folderPath)
                fs.rmSync(sessionedOutputs[key].folderPath, { recursive: true, force: true });
            else
                logger.debug(`No folderPath recorded for ${key}, nothing to remove`)
        }
        else if (!sessionedOutputs[key].searchingOutputFound && !isFileWriterOutput(sessionedOutputs[key].filePath)) {
            // ignoringOutputId was honoured only for folders (see above), never here: that is why
            // the session file of the run in progress was deleted milliseconds after being
            // written, and GET /api/report then failed with ENOENT.
            // The size-based sweep above may already have removed this very file: the map still
            // holds the entry, so without this check we inspected a missing file (logging a
            // misleading "not self-contained") and then unlinked it, and that ENOENT escaped
            // uncaught all the way up to printFinalReportAndSendResponse.
            if (!fs.existsSync(sessionedOutputs[key].filePath))
                logger.debug(`Skipping session ${key}: already removed earlier in this sweep`)
            else if (pathBelongsToProtectedSession(sessionedOutputs[key].filePath, ignoringOutputId))
                logger.debug(`Keeping session ${key}: it belongs to the mapping currently being finalized`)
            // A standalone/legacy session holds its own outputFile, and so does any mapping small
            // enough never to have produced a batched folder: neither is an orphan.
            else if (sessionIsSelfContained(sessionedOutputs[key].filePath))
                logger.debug(`Keeping session ${key}: self-contained (it carries its own outputFile)`)
            else {
                logger.warn(`Orphan session detected: ${key}`)
                logger.debug(`Deleting file ${sessionedOutputs[key].filePath} for orphan session...`)
                try {
                    fs.unlinkSync(sessionedOutputs[key].filePath)
                } catch (error) {
                    logger.error(`Could not delete orphan session ${sessionedOutputs[key].filePath}:`, error)
                }
            }
        }
    logger.debug(sessionedOutputs)
    // usedMB is accumulated while walking the snapshot, i.e. BEFORE the deletions below it
    // triggered: it says how much was there, not how much is left. Report it as such, and
    // measure the size that actually remains.
    logger.debug("Filesystem storage size for sessions and outputs before cleanup: ", Number(usedMB.toFixed(3)), " MB")
    const remainingMB = measureOutputMB()
    logger.debug("Filesystem storage size for sessions and outputs after cleanup: ", Number(remainingMB.toFixed(3)), " MB")
    // Task: an output requested asynchronously beyond fileMaxStorageMB is kept while its session runs or is
    // being finalized (the client is still reading it): say so instead of failing silently to stay in the limit.
    if (remainingMB > (config.fileMaxStorageMB || 500)) {
        const kept = protectedSessionIds(ignoringOutputId)
            .filter(id => fs.existsSync("./output/" + id))
            .map(id => `${id} (${folderSizeMB("./output/" + id).toFixed(1)} MB)`)
        logger.warn(`Filesystem output storage is still ${remainingMB.toFixed(1)} MB, above fileMaxStorageMB (${config.fileMaxStorageMB || 500} MB)` +
            (kept.length ? `: kept the output of running / just finished sessions ${kept.join(", ")}` : ""))
    }
}

// Walks ./output/ and sums what is on disk right now. Deletions use rmSync on whole folders,
// whose total size is not known at deletion time, so subtracting as we go would drift: a fresh
// pass over a few dozen files is cheaper than a wrong number.
function measureOutputMB() {
    let bytes = 0
    for (const entry of readDirRecursive("./output/")) {
        if (entry.folder) continue
        try {
            bytes += fs.statSync("./" + entry).size
        } catch (error) {
            logger.debug(`Could not size ${entry}, skipping it in the total: ${error.code}`)
        }
    }
    return bytes / (1024 * 1024)
}

function ngsi(NGSI_entity, confIn) {
    const conf = confIn || config;
    return (((NGSI_entity == undefined) && conf.NGSI_entity || NGSI_entity).toString() === 'true')
}

/* The per-request config is built with JSON.parse(JSON.stringify(config)) (see auth.js),
 * a round-trip that turns RegExp literals into {} and would silently disable all cleaning.
 * Resolve the pattern defensively: use it if it is a real RegExp, rebuild it if it arrived
 * as a string (the documented "regex provided from the request in server mode"), and
 * otherwise fall back to the module-level config, which always holds real RegExp objects.
 */
const resolveCleanRegex = (conf, NGSI_entity) => {
    const key = ngsi(NGSI_entity, conf) ? "default" : "custom";
    const candidate = conf && conf.regexClean ? conf.regexClean[key] : undefined;
    if (candidate instanceof RegExp)
        return candidate;
    if (typeof candidate === 'string' && candidate.length > 0)
        try {
            return new RegExp(candidate, 'g');
        } catch (error) {
            logger.error(`Invalid regexClean.${key} provided: ${candidate}`);
        }
    return config.regexClean[key];
};

const cleanString = (string, NGSI_entity, conf) => {
    var result = '';
    if (typeof string === 'string')
        // Data values and field names are only stripped when regexCleanDest is "all".
        // With any other value the regexClean profile applies to entity ids only
        // (cleanIdString), since characters such as "(" ")" are legitimate in values.
        result = (conf || config).regexCleanDest === "all"
            ? string.replace(resolveCleanRegex(conf, NGSI_entity), ' ')
            : string;

    return result;

};

const cleanIdString = (string, NGSI_entity, conf) => {
    var result = '';
    if (typeof string === 'string')
        // Ids are ALWAYS cleaned, regardless of regexCleanDest.
        result = string.replace(resolveCleanRegex(conf, NGSI_entity), ' ')
            .replace(/à/g, 'a')
            .replace(/ù/g, 'u')
            .replace(/é|è/g, 'e')
            .replace(/ò/g, 'o');

    return result;
};


const cleanNumber = (number) => {
    return number;
};

/* confIn is the PER-REQUEST config. It must be threaded all the way down to cleanString,
 * otherwise options such as regexCleanDest only work when set in config.js and are
 * silently ignored when specified in the body of a single mapping request.
 * Falls back to the module-level config when omitted, for backward compatibility.
 */
const cleanPair = (key, value, NGSI_entity, confIn) => {

    const conf = confIn || config;

    if (value instanceof Array) {
        var arrayResult = {};
        var arrayValues = [];
        for (var i = 0; i < value.length; i++) {
            var elem = value[i];

            arrayValues[i] = cleanPair(key, elem, NGSI_entity, conf).value;
        }
        arrayResult.key = cleanString(key, NGSI_entity, conf);
        arrayResult.value = arrayValues;
        return arrayResult;

    } else if (value !== null && typeof value === 'object') {
        var result = {};
        var objResult = {};
        Object.keys(value).forEach(function (objKey) {
            var aux = cleanPair(objKey, value[objKey], NGSI_entity, conf);
            objResult[aux.key] = aux.value;
        });
        result.key = cleanString(key, NGSI_entity, conf);
        result.value = objResult;
        return result;

    } else {

        var result = {};
        result.key = cleanString(key, NGSI_entity, conf);
        if (typeof value === 'string')
            result.value = cleanString(value, NGSI_entity, conf);
        else if (value !== null) {
            result.value = cleanNumber(value, NGSI_entity);
        }
        else
            result.value = '';

        return result;
    }
};

const cleanRow = (row, NGSI_entity, confIn) => {

    var result = {};

    Object.keys(row).forEach(function (key) {
        var value = row[key];
        var newPair = cleanPair(key, value, NGSI_entity, confIn || config);
        result[newPair.key] = newPair.value;
    });

    return result;
};

const uuid = () => {
    var uuid = "", i, random;
    for (i = 0; i < 32; i++) {
        random = Math.random() * 16 | 0;

        if (i == 8 || i == 12 || i == 16 || i == 20) {
            uuid += "-"
        }
        uuid += (i == 12 ? 4 : (i == 16 ? (random & 3 | 8) : random)).toString(16);
    }
    return uuid;
};


/* Create Final SynchroniCity id, according to defined Id Pattern
 * 
 *  If the entityName is not empty
 *     if it isIdPrefix, concatenate entityName with rowNumber
 *     else use only EntityName (should have a mapped unique value)
 *  else
 *     use as entityName the sourcefilename + rowNumber
 * 
 * 
 */
/* The name of a source in the ids built without entitySourceId: the last part of a path, a URL or a Minio object name,
 * without query, fragment and extension ("input/bikes.csv", "https://x.it/a/bikes.csv?y=1" -> "bikes"); a name that is
 * not a path (a source saved in the database) stays as it is. extractFilenameFromPath matched only Windows paths.
 */
const sourceNameForId = (text) => {
    if (typeof text !== 'string' || text.trim() === '')
        return undefined
    const last = text.split(/[?#]/)[0].split(/[\\/]/).filter(Boolean).pop()
    return last ? (last.replace(extensionPattern, '') || last) : undefined
}

/* The time of the mapping in the ids, the same for every row of one mapping: computed at the first row and kept in
 * the config of the request (a new copy for each request, see service.mapData). Compact UTC: 20261217T103045123Z.
 */
const mappingTimestamp = (config) => config.idTimestamp || (config.idTimestamp = new Date().toISOString().replace(/[-:.]/g, ''))

const createSynchId = (type, site, service, group, entityName, isIdPrefix, rowNumber, NGSI_entity, config) => {
    logger.debug({ service, group })
    if (type === undefined)
        type = "SomeType"
    // a presence check, not a truthy one: an id 0 is an id (it fell back to the one built from the row number)
    if (entityName !== undefined && entityName !== null && entityName !== '') {
        if (isIdPrefix)
            entityName = ('' + entityName).replace(/\s/g, "") + "-" + rowNumber;
        else
            entityName = ('' + entityName).replace(/\s/g, "");
    } else {
        // No entitySourceId (decided 2026-12-17): <source name>-<time of the mapping>-<row>, or <time>-<row> when the
        // source has no name (inline data). Before: config.sourceDataPath + row, which in server mode is the input
        // folder of the server ("input/-1"): the same ids for every request, so two datasets overwrote each other in
        // Orion. The source name is set per request by service.mapData (config.idSourceName); from the command line
        // sourceDataPath is the source file itself.
        const sourceName = config.idSourceName ?? (config.mode === 'commandLine' ? sourceNameForId(config.sourceDataPath) : undefined)
        entityName = [sourceName, mappingTimestamp(config), rowNumber]
            .filter(part => part !== undefined && part !== null && part !== '')
            .join('-')
            .replace(/\s/g, "");
    }

    // Group field is optional
    return "urn:ngsi-ld:" + type + ":" + (site ? site + ":" : "") + (service ? service + ":" : "") + (group ? group + ":" : "") + cleanIdString(entityName, NGSI_entity, config);
};


const extractFilenameFromPath = (string) => {

    var match = string.match(filenameFromPathPattern);
    if (match && match.length > 2)
        return match[3];
    else
        return string;

};

const parseFilePath = (pathString) => {

    return pathParse(pathString);

};
// Utility function that prints the final report by using the input logger

/*function spaceCleaner(object) {//TODO IMPORTANT prevent stack overflow
    for (let sub in object)
        if (typeof object[sub] === "object" || typeof object[sub] === "array") object[sub] = spaceCleaner(object[sub]);
        else if (typeof object[sub] === "string" && object[sub][0] == " ") object[sub] = object[sub].substring(1, object[sub].length)
    return object
}*/

/*function spaceCleaner(object) {
    stack = [object];
 
    while (stack.length > 0) {
        let current = stack.pop();
 
        for (let sub in current) {
            if (typeof current[sub] === "object" && current[sub] !== null) {
                stack.push(current[sub]); 
            } else if (typeof current[sub] === "string" && current[sub][0] === " ") {
                current[sub] = current[sub].substring(1); 
            }
        }
    }
 
    return object; 
}*/

/*function spaceCleaner(object) {//TODO this is not done yet (it should clean just the values and not also the keys)
    object = JSON.stringify(object)
    while (field.replaceAll('" ', '"') != field) field = field.replaceAll('" ', '"')
    while (field.replaceAll(' "', '"') != field) field = field.replaceAll(' "', '"')
}*/

let stackCalls = 0
let called = false
async function spaceCleaner(object) {

    /*while (called){
        await sleep(10)
        logger.debug(stackCalls)
    }
    called = true
    let r = spaceCleaner0(object)
    called = false*/
    //return r 

    for (let o of object)
        o = spaceCleaner0(o)
    return object
}

function spaceCleaner0(object) {
    stackCalls++
    //logger.debug("Stack calls ", stackCalls)
    if (stackCalls > 3000)
        console.debug(object)
    if (Array.isArray(object)) {
        for (let sub of object)
            if (typeof sub === "object")
                sub = spaceCleaner0(sub);
            else
                if (typeof sub === "string" && sub[0] == " ") sub = sub.substring(1, sub.length)
    }
    else
        for (let sub in object)
            if (typeof object[sub] === "object")
                object[sub] = spaceCleaner0(object[sub]);
            else
                if (typeof object[sub] === "string" && object[sub][0] == " ") object[sub] = object[sub].substring(1, object[sub].length)
    stackCalls--
    return object
}

const bodyMapper = (body, query) => {

    if (body.mapperRecordID || body.adapterID || query.mapID) body.mapID = body.mapperRecordID || body.adapterID || query.mapID

    let sourceData = {
        name: body.sourceDataIn,
        minioObjName: body.sourceDataMinio?.name || body.prefix,
        minioBucketName: body.sourceDataMinio?.bucket || body.bucketName,
        //minioObjEtag: body.sourceDataMinio.etag,
        id: body.sourceDataID,
        type: body.sourceDataType,
        url: body.sourceDataURL,
        data: body.sourceData,
        path: body.path
    }

    let map
    if (body.mapPathIn) //TODO this map handle must be consistent. Only object, not string or array or object
        map = config.sourceDataPath + body.mapPathIn
    else if (body.mapID) {
        map = {
            id: body.mapID
        }
    }
    else if (body.mapData) {
        map = [
            body.mapData,
            "mapData"
        ]
    }
    else if (body.mapDescription) {
        map = {
            description: body.mapDescription
        }
    }
    let dataModel = {
        name: body.dataModelIn,
        id: body.dataModelID,
        data: body.dataModel,
        url: body.dataModelURL,
        schema_id: body.dataModel?.$id
    }

    if (body.config) {
        if (body.NGSI_entity !== undefined)
            body.config.NGSI_entity = body.NGSI_entity
        if (body.csvDelimiter !== undefined)
            body.config.csvDelimiter = body.csvDelimiter
    }
    else if (body.NGSI_entity !== undefined || body.csvDelimiter !== undefined)
        body.config = {
            NGSI_entity: body.NGSI_entity,
            csvDelimiter: body.csvDelimiter
        }

    let decodeOptions = body.decodeOptions

    return {
        sourceData,
        map,
        decodeOptions,
        dataModel
    }
};

const init = async () => {
    if (process.dataModelMapper)
        process.dataModelMapper.lockMapping = true
    let deletedCount = 0;

    const deleteTemp = (dir, keyword) => {
        return new Promise((resolve, reject) => {
            fs.readdir(dir, (err, files) => {
                if (err) {
                    logger.error("Errore durante la lettura della directory:", err);
                    return reject(err);
                }

                const deletePromises = files.map((file) => {
                    const filePath = path.join(dir, file);

                    if (file.includes(keyword)) {
                        return new Promise((res, rej) => {
                            fs.unlink(filePath, (err) => {
                                if (err) {
                                    logger.error(`Errore durante l'eliminazione del file ${filePath}:`, err);
                                    rej(err);
                                } else {
                                    logger.info(`File ${file} eliminato.`);
                                    deletedCount++;
                                    res();
                                }
                            });
                        });
                    } else {
                        return Promise.resolve();
                    }
                });

                Promise.all(deletePromises).then(resolve).catch(reject);
            });
        });
    };

    await Promise.all([
        deleteTemp("dataModels/", "DataModelTemp"),
        deleteTemp(config.sourceDataPath || "", "sourceFileTemp"),
    ]);

    logger.debug("Deleted trash files", deletedCount);
    process.dataModelMapper.lockMapping = false
};

const hasNull = (obj) => Object.values(obj).some(value => value === null);
const hasNumberKeys = (obj) => Object.keys(obj).some(key => Number.isFinite(parseInt(key)));

const sendOutput = async (config, res) => {
    try {
        while (res?.dmm?.outputFile && !res?.dmm?.outputFile[0])
            res.dmm.outputFile.shift()
        if (config.deleteEmptySpaceAtBeginning)
            res.dmm.outputFile = await spaceCleaner(res.dmm.outputFile)
        if (config.rowStart)// && hasNull(res?.dmm?.outputFile[0] && hasNumberKeys(res?.dmm?.outputFile[0])))
            res.dmm.outputFile = res.dmm.outputFile.slice(config.rowStart - 1)
    }
    catch (error) {
        logger.error(error)
        if (config.mappingReport)
            try {
                if (!res.dmm.outputFile[res.dmm.outputFile.length - 1]["MAPPING_REPORT"].Details)
                    res.dmm.outputFile[res.dmm.outputFile.length - 1]["MAPPING_REPORT"].Details = { errors: [{ error }] }
                else if (!res.dmm.outputFile[res.dmm.outputFile.length - 1]["MAPPING_REPORT"].Details.errors)
                    res.dmm.outputFile[res.dmm.outputFile.length - 1]["MAPPING_REPORT"].Details.errors = [{ error }]
                else
                    res.dmm.outputFile[res.dmm.outputFile.length - 1]["MAPPING_REPORT"].Details.errors.push([{ error }])
            }
            catch (error) {
                logger.error(error)
            }
    }
    //if (parseInt((res.dmm.outputFile[res.dmm.outputFile.length - 1].MAPPING_REPORT.Mapped_and_NOT_Validated_Objects)[0].charAt(0))) process.res.status(400).send({ errors: res.dmm.outputFile.errors || "Validation errors", report: res.dmm.outputFile[res.dmm.outputFile.length - 1] })
    //else 
    // ?. : rowStart / spaceCleaner can leave outputFile empty, and the throw here skipped deleteSession
    if (!config.mappingReport && res.dmm.outputFile?.[res.dmm.outputFile.length - 1]?.MAPPING_REPORT)
        res.dmm.outputFile.pop()
    //try {
    //await res.write(res.dmm.outputFile);
    //await res.end()
    //await res.send(res.dmm.outputFile);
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
        if (fs.existsSync(res.dmm.sourceTempName))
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
        else if (config.dontWriteTempFiles)
            logger.debug("no files to delete")
        else
            logger.warn("Strangely, no files to delete. Control your own to prevent memory leak")
    }
    catch (error) {
        logger.error(`Errore durante l'eliminazione del file ${res.dmm.sourceTempName}:`);
        logger.error(error)
    }
    /*}
    catch (error) {
        logger.error(error)
    }*/
    let outputDataTempWriting = {}
    let outputId = res.dmm.outputID //common.createRandId() + source.type
    // In streamMode the controller already answered with { id } (see controller.mapData), so the
    // response is closed by the time we get here and res.set() raised ERR_HTTP_HEADERS_SENT.
    // That exception aborted the rest of this function, including the writeFileSync below, so
    // ./output/output<id>.json was never produced and GET /api/report had nothing to read.
    // streamMode lives in req.query and is not visible here: headersSent covers it and every
    // other already-answered case.
    if (!res.headersSent)
        res.set('outputId', outputId);
    else
        logger.debug("Response already sent (e.g. streamMode): skipping the outputId header")
    const finalReport = res.dmm.outputFile?.[res.dmm.outputFile.length - 1]
    if (config.mappingReport && finalReport?.MAPPING_REPORT)
        finalReport.MAPPING_REPORT.outputId = outputId
    else
        logger.debug(finalReport)
    //await Session.insertMany([{ sessionId: outputId }])
    try {
        if (res.dmm.source.data && res.dmm.source.url)
            res.dmm.source.data = undefined
        // source.download.data is the same Buffer fetched by the downloader (service.js).
        // JSON.stringify would expand it via Buffer.prototype.toJSON into one array element per
        // byte (sparse/dictionary-mode array), exhausting the heap on large datasets.
        if (res.dmm.source.download)
            res.dmm.source.download = undefined
        if (config.sessionLocation.filesystem)
            // JSON.stringify is mandatory: writeFileSync rejects a plain object with
            // ERR_INVALID_ARG_TYPE, so the enabled branch could only ever throw. The Mongo
            // branch below legitimately passes the object, since Mongo accepts it.
            // The placeholder is stringified too, so readers can JSON.parse it either way.
            // res.dmm holds config, source and promises, so it can contain cycles: a plain
            // JSON.stringify throws "Converting circular structure to JSON", the catch below
            // swallows it and the file is never created, which surfaces much later as an ENOENT
            // in GET /api/report. Drop already-seen objects instead of failing.
            fs.writeFileSync('./output/output' + outputId + '.json', safeStringify(config.enableSessions ? res.dmm : "Sessions disabled"), "utf8");
        if (config.sessionLocation.mongo)
            await persistSessionToMongo(outputId, res.dmm, config)
    }
    catch (error) {
        // Say WHICH file failed and why: this silence is what turned a write failure into an
        // unexplained ENOENT inside GET /api/report, one poll later.
        logger.error(`Could not persist the session for outputId ${outputId}. GET /api/report and GET /api/session will not find it:`)
        logger.error(error)
        //logger.error(res.dmm)
        outputDataTempWriting.value = 'Error during output file creation.'
    }
    //if (config.sessionLocation.filesystem)
    //    await finish(outputDataTempWriting)
    if (!config.manualCheckMaximumSpaceOverflow)
        await checkMaximumSpaceOverflow(outputId)
    //const deleteSession = 
    logger.debug(res.dmm.outputFile?.[res.dmm.outputFile.length - 1])
    res.dmm.deleteSession()
    if (config.forceInitAfterMapping)
        await init()
    //res = null
    //res.dmm = {};
    //res.dmm.finished = true
    process.dataModelMapper.map = undefined
    process.dataModelMapper.resetConfig = undefined
    logger.debug("Processing time : ", Date.now() - process.env.start)
    console.debug("Processing time : ", Date.now() - process.env.start)
};

const printFinalReportAndSendResponse = async (loggerr, minioObj, config, res) => {

    if (config.validCount + config.unvalidCount < config.rowNumber)
        config.unvalidCount = config.rowNumber - config.validCount

    logger.info('\n--------  MAPPING REPORT ----------\n' +
        '\t Processed objects: ' + config.rowNumber + '\n' +
        '\t Mapped and Validated Objects: ' + config.validCount + '/' + config.rowNumber + '\n' +
        '\t Mapped and NOT Validated Objects: ' + config.unvalidCount + '/' + config.rowNumber + '\n' +
        '-----------------------------------------');

    if (config.mode == 'server') {
        //Mapping report in output file

        while (isOrionWriterActive(config) && (config.orionWrittenCount + config.orionUnWrittenCount < config.validCount)) {
            await sleep(1000, "Orion writing progress :" + (config.orionWrittenCount + config.orionUnWrittenCount) + "/" + config.validCount)
        }

        //logger.debug(config.orionWriter)

        if (!res.dmm.outputFile)
            res.dmm.outputFile = [{
                MAPPING_REPORT: {
                    Processed_objects: config.rowNumber,
                    Mapped_and_Validated_Objects: config.validCount + '-' + config.rowNumber,
                    Mapped_and_NOT_Validated_Objects: config.unvalidCount + '-' + config.rowNumber,
                    Details: {
                        outputId: res.dmm.outputID
                    }
                },
                ORION_REPORT: isOrionWriterActive(config) ? {
                    "Object written to Orion Context Broker": config.orionWrittenCount.toString() + '/' + config.validCount.toString(),
                    "Object NOT written to Orion Context Broker": config.orionUnWrittenCount.toString() + '/' + config.validCount.toString(),
                    "Object SKIPPED": config.orionSkippedCount.toString() + '/' + config.validCount.toString(),
                    details: config.orionWriter.details
                } : "Orion writer not enabled"
            }]
        else
            res.dmm.outputFile[res.dmm.outputFile.length] = {
                MAPPING_REPORT: {
                    Processed_objects: config.rowNumber,
                    Mapped_and_Validated_Objects: config.validCount + '-' + config.rowNumber,
                    Mapped_and_NOT_Validated_Objects: config.unvalidCount + '-' + config.rowNumber,
                    Details: {
                        outputId: res.dmm.outputID
                    }
                },
                ORION_REPORT: isOrionWriterActive(config) ? {
                    "Object written to Orion Context Broker": config.orionWrittenCount.toString() + '/' + config.validCount.toString(),
                    "Object NOT written to Orion Context Broker": config.orionUnWrittenCount.toString() + '/' + config.validCount.toString(),
                    "Object SKIPPED": config.orionSkippedCount.toString() + '/' + config.validCount.toString(),
                    details: config.orionWriter.details
                } : "Orion writer not enabled"
            }

        if (config.report?.errorsDetails)
            res.dmm.outputFile[res.dmm.outputFile.length - 1]["MAPPING_REPORT"].Details.errors = res.dmm.errors
        // values the mapping adapted to their field (e.g. a scalar wrapped in an array): mapped, but worth a look
        if (config.report?.errorsDetails && res.dmm.warnings?.length)
            res.dmm.outputFile[res.dmm.outputFile.length - 1]["MAPPING_REPORT"].Details.warnings = res.dmm.warnings

        try {
            /*if (isMinioWriterActive()) {
                logger.debug("minio is enabled")
                for (let obj of res.dmm.outputFile) {
                    logger.debug("minio writing")
                    try {
                        logger.debug("minioObj.name")
                        logger.debug(minioObj.name)
                        let bucketName = minioObj.bucket || config.minioWriter.defaultOutputFolderName || "output"
                        let objectName = (obj[minioObj.name]?.concat(obj[config.entityNameField] || obj.id || Date.now().toString()) || minioObj.name.concat("/output_processed_").concat(Date.now().toString()) || Date.now().toString())//.toLowerCase()
                        logger.debug("bucket name")
                        logger.debug(bucketName)
                        logger.debug("object name")
                        logger.debug(objectName)
                        if (!obj.MAPPING_REPORT && !obj.ORION_REPORT)
                            await minioWriter.stringUpload(bucketName, objectName, obj)
                    }
                    catch (error) {
                        logger.error(error)                     
                    }
                    logger.debug("minio writing done")
                }
                logger.debug("written to minio")
            }*/
            await sendOutput(config, res);
        }
        catch (error) {
            logger.error(error)
            //crash
            res.dmm.outputFile = [];
            // Without this the session was never closed: no answer for a synchronous client, "running" forever
            // in GET /reportSync for a streamed one.
            if (!res.dmm.sessionClosed)
                try {
                    res.dmm.deleteSession?.(error)
                } catch (closeError) {
                    logger.error(closeError)
                }
        }
    }
};

const addAuthenticationHeader = (headers) => {
    if (config.OAUTH_TOKEN) {
        headers.Authorization = ('Bearer ' + config.OAUTH_TOKEN);
    }
    if (config.PAUTH_TOKEN) {
        headers['x-auth-token'] = config.PAUTH_TOKEN;
    }
};

const getDataModelPath = (dataModelName) => {
    if (dataModelName && checkInputDataModel(config.modelSchemaFolder, dataModelName))
        return path.join(config.modelSchemaFolder, dataModelName + '.json');
    else
        return undefined;
};

const checkInputDataModel = (folderPath, dataModel) => {

    var schemaFiles = require('fs').readdirSync(folderPath);
    if (schemaFiles)
        return schemaFiles.indexOf(dataModel + '.json') > -1;
    else
        return false;

};

const getActiveWriters = () => {

    return config.writers;
};

const isFileWriterActive = (configIn) => {
    return (configIn || config).writers.includes('fileWriter');
};

const isOrionWriterActive = (configIn) => {
    return (configIn || config).writers.includes('orionWriter');
};

const isWriterActive = (writerName, configIn) => {
    return (configIn || config).writers.includes(writerName);
};

const isReadableFileStream = (obj) => {
    return isFileStream.readable(obj);
};

const isReadableStream = (obj) => {
    return obj.readable;
};

const promiseTimeout = (ms, promise) => {

    // Create a promise that rejects in <ms> milliseconds
    let timeout = new Promise((resolve, reject) => {
        let id = setTimeout(() => {
            clearTimeout(id);
            reject('Timed out in ' + ms + 'ms.');
        }, ms);
    });

    // Returns a race between our timeout and the passed in promise
    return Promise.race([
        promise,
        timeout
    ]);
};

/*
 * Restore the default configurations, if any was ovverriden by the request ones
 */
const restoreDefaultConfs = () => {
    config.rowStart = config.old_rowStart;
    config.rowEnd = config.old_rowEnd;
    config.orionUrl = config.old_orionUrl;
    config.updateMode = config.old_updateMode;
    config.fiwareService = config.old_fiwareService;
    config.fiwareServicePath = config.old_fiwareServicePath;
    config.outFilePath = config.old_outFilePath;
    config.idSite = config.old_idSite;
    config.idService = config.old_idService;
    config.idGroup = config.old_idGroup;
};

const encode = (encoding, value) => {
    if (encoding == "base64")
        return base64.encode(value)
    return value
};

const waiting = async (flag) => {
    while (process.dataModelMapper[flag])
        await process.dataModelMapper.sleep(100, "Waiting " + flag)
}

module.exports = {
    cleanString: cleanString,
    cleanPair: cleanPair,
    cleanRow: cleanRow,
    uuid: uuid,
    createSynchId: createSynchId,
    sourceNameForId: sourceNameForId,
    extensionPattern: extensionPattern,
    httpPattern: httpPattern,
    printFinalReportAndSendResponse: printFinalReportAndSendResponse,
    extractFilenameFromPath: extractFilenameFromPath,
    addAuthenticationHeader: addAuthenticationHeader,
    getDataModelPath: getDataModelPath,
    checkInputDataModel: checkInputDataModel,
    parseFilePath: parseFilePath,
    isValidPath: isValidPath,
    getActiveWriters: getActiveWriters,
    isFileWriterActive: isFileWriterActive,
    isOrionWriterActive: isOrionWriterActive,
    isWriterActive: isWriterActive,
    isMinioWriterActive: isMinioWriterActive,
    isReadableFileStream: isReadableFileStream,
    isReadableStream: isReadableStream,
    promiseTimeout: promiseTimeout,
    restoreDefaultConfs: restoreDefaultConfs,
    encode: encode,
    bodyMapper: bodyMapper,
    waiting,
    createRandId,
    init,
    checkMaximumSpaceOverflow,
    markSessionActive,
    markSessionEnded,
    hasOwnOutputRows,
    persistSessionToMongo,
    outputCollectionName
};