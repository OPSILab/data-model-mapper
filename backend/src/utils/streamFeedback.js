const fs = require("fs")
const logger = require('percocologger')

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// config.waitForFeedback (sent by the Source Connector): after writing a part, wait until the client says it
// has stored it (GET /api/feedback?id=<id>), so the parts do not pile up faster than they are consumed.
// Per session and per part: feedback[id] is the highest part acknowledged (a number), or true from clients that
// send no part number; "*" comes from clients that send no id. Gives up after streamFeedbackTimeoutMs.
// With config.deleteAckedParts the acknowledged part is then emptied (see emptyAckedPart).
// Used by parsers/sdmx.js (map) and utils/decoders/sdmx.js (parse).
async function waitForFeedback(id, part, config) {
  if (!process.dmm)
    process.dmm = {}
  if (!process.dmm.feedback)
    process.dmm.feedback = {}
  const feedback = process.dmm.feedback
  const timeout = Number(config.streamFeedbackTimeoutMs) || 30 * 60 * 1000
  const start = Date.now()
  logger.debug(`Session ${id}: part ${part} written, waiting for feedback to continue processing...`)
  const acknowledged = () => feedback["*"] || feedback[id] === true || (typeof feedback[id] === "number" && feedback[id] >= part)
  while (!acknowledged()) {
    // GET /api/feedback?id=<id>&stop=true: the client has what it wanted (the GUI's preview of an SDMX source reads
    // only the first part) and the session ends here instead of decoding the rest
    if (process.dmm.stopped?.has(id)) {
      process.dmm.stopped.delete(id)
      throw new Error(`Session ${id}: stopped by the client after part ${part}`)
    }
    if (Date.now() - start > timeout)
      throw new Error(`Session ${id}: no feedback for part ${part} after ${timeout / 1000}s, the client stopped reading the output`)
    await sleep(500)
  }
  if (feedback[id] === true) // one-shot acknowledgement: consumed. A part number stays (it only grows)
    delete feedback[id]
  delete feedback["*"]
  if (config.deleteAckedParts)
    emptyAckedPart(id, part, config)
}

// The client has stored the part: its data can go. Done here, on the acknowledgement, and not when the part is
// read: until the feedback the client may read the same part again (a lost response, a retry) and must find it
// whole. Overwritten with "[]" (valid JSON, no unlink): the file stays, so the session keeps its outputs for the
// cleanup in utils.checkMaximumSpaceOverflow, and a late read gets an empty part instead of a parse error.
// writeFileSync on the existing file, without unlink: on Windows re-creating a just-deleted file can fail with
// EPERM while another handle (antivirus, indexer, watcher) still holds it.
// Filesystem only: with sessionLocation.mongo the parts are documents of the output collection.
function emptyAckedPart(id, part, config) {
  if (!config.sessionLocation?.filesystem)
    return
  const file = "./output/" + id + "/" + part + ".json"
  try {
    if (fs.existsSync(file)) {
      const size = fs.statSync(file).size
      fs.writeFileSync(file, "[]", "utf8")
      config.outputBytesStored = Math.max(0, Number(config.outputBytesStored || 0) - size + 2)
    }
  } catch (error) {
    // the data is already stored by the client: a part left on disk is only space, not a reason to fail
    logger.warn(`Session ${id}: could not empty acknowledged part ${part}:`, error.message)
  }
}

// Task: an output requested asynchronously (streamMode) that grows beyond the configured maximum
// (fileMaxStorageMB with sessionLocation.filesystem, mongoMaxStorageMB with mongo only). Decided behaviour:
// the mapping goes on and its output is never removed by the cleanup while the session runs (utils.js,
// activeSessions), but it is logged, once per session, so an unexpected cleanup of the other sessions has an
// explanation. Only the space still taken counts: parts emptied by deleteAckedParts are subtracted.
// Called by both flushRows after writing a part; bytes = size of the part just written.
function noteOutputPartWritten(id, part, bytes, config) {
  if (!config)
    return
  config.outputBytesStored = Number(config.outputBytesStored || 0) + Number(bytes || 0)
  const maxMB = config.sessionLocation?.filesystem ? (config.fileMaxStorageMB || 500) : (config.mongoMaxStorageMB || 500)
  const storedMB = config.outputBytesStored / (1024 * 1024)
  if (storedMB > maxMB && !config.outputOverLimitWarned) {
    config.outputOverLimitWarned = true
    logger.warn(`Session ${id}: after part ${part} its output takes ${storedMB.toFixed(1)} MB, above the configured ` +
      `maximum of ${maxMB} MB (${config.sessionLocation?.filesystem ? "fileMaxStorageMB" : "mongoMaxStorageMB"}). ` +
      `The mapping goes on and this output is kept until the session ends; the cleanup will free other sessions instead.`)
  }
}

module.exports = { waitForFeedback, noteOutputPartWritten }
