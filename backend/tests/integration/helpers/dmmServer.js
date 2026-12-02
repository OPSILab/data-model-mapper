/* Child-process entry that runs the real Data Model Mapper server for the integration tests.
 *   node tests/integration/helpers/dmmServer.js <workDir>
 * DMM_TEST_CONFIG (JSON) is merged into config.js before anything else reads it (mongo, httpPort, sessionLocation...).
 * The modules are loaded from backend/ (some read ./src/... at require time), then the process moves to <workDir>:
 * ./output, ./input, ./cachedData, ./logs of the tests never touch the ones of the real installation.
 */
const path = require("path")
const fs = require("fs")
const BACKEND = path.resolve(__dirname, "../../..")
const workDir = path.resolve(process.argv[2])

function merge(target, patch) {
    for (const [key, value] of Object.entries(patch))
        if (value && typeof value === "object" && !Array.isArray(value) && target[key] && typeof target[key] === "object")
            merge(target[key], value)
        else
            target[key] = value
    return target
}

process.chdir(BACKEND)
for (const dir of ["output", "input", "logs", "cachedData", "dataModels", "reports/validation", "reports/orion"])
    fs.mkdirSync(path.join(workDir, dir), { recursive: true })
process.percocologger = {
    ...require(path.join(BACKEND, "percocologger.config.json")),
    logPath: path.join(workDir, "logs") + path.sep,
    logLevel: process.env.DMM_TEST_LOG_LEVEL || "error",
    saveLog: false
}
process.env.LEVEL = process.percocologger.logLevel
process.dataModelMapper = {}
const config = require(path.join(BACKEND, "config"))
merge(config, JSON.parse(process.env.DMM_TEST_CONFIG || "{}"))
config.mode = "server"
require(path.join(BACKEND, "src/server/api/routes/router.js")) // every module, while ./src is reachable
process.chdir(workDir)
// the temporary data models are written to ./dataModels (relative) and looked up in modelSchemaFolder
config.modelSchemaFolder = path.join(workDir, "dataModels")
require(path.join(BACKEND, "src/server/server.js"))()
