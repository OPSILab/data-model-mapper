/* The client side of a streamed mapping, as the Source-Connector of the Query Engine Suite does it
 * (Source-Connector/api/services/service.js: executeRequest and readMappingSession), plus the registration of the
 * light maps (assets/register-light-maps.mjs). axios rather than fetch: the mapper also runs on Node 16.
 */
const axios = require("axios")
const maps = require("../../../assets/maps.js")

const http = axios.create({ validateStatus: () => true, timeout: 60000 })
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const q = encodeURIComponent

// config sent by the Source-Connector: map (newSdmxDecode true) or parse (false), always streamed with feedback
// format: "sdmx-xml" (the Orion distributions), "sdmx-csv" or "sdmx-tsv"
function sourceConnectorBody(url, { map = false, config = {}, format = "sdmx-xml" } = {}) {
    return {
        sourceDataType: format,
        sourceDataURL: url,
        decodeOptions: { decodeFrom: format },
        config: {
            NGSI_entity: false,
            ignoreValidation: true,
            writers: [],
            disableAjv: true,
            mappingReport: true,
            newSdmxDecode: map,
            waitForFeedback: true,
            deleteAckedParts: true,
            ...config
        },
        ...(map ? { mapDescription: url } : {})
    }
}

// POST .../transform (map) or .../parse with streamMode=true: { id } at once
async function startSession(api, url, options = {}) {
    const endpoint = options.map ? "/map/transform" : "/parse"
    const res = await http.post(api + endpoint, sourceConnectorBody(url, options), { params: { streamMode: true } })
    if (res.status != 200 || !res.data?.id)
        throw new Error(`${endpoint} answered ${res.status}: ${JSON.stringify(res.data)}`)
    return res.data.id
}

const getPart = (api, id, index, lastId) => http.get(`${api}/output?id=${q(id)}&index=${index}&lastId=${lastId}`)
const getState = (api, id) => http.get(`${api}/reportSync?id=${q(id)}`).then(res => res.data)
const sendFeedback = (api, id, part) => http.get(`${api}/feedback?id=${q(id)}&part=${part}`)

/* readMappingSession: part n, stored, feedback n+1; on [] ask /reportSync; completed and still [] -> end.
 * Returns { rows, parts (sizes in order), state (the last /reportSync), states (every state seen) }.
 * onPart(rows, index) runs before the feedback; feedback: false never sends it; startIndex: parts already handled
 * by the test (filesystem only: with MongoDB the reading goes on from lastId).
 */
async function readSession(api, id, { onPart, feedback = true, timeoutMs = 60000, startIndex = 0 } = {}) {
    const rows = [], parts = [], states = []
    let index = startIndex, lastId, completed = false, state
    const deadline = Date.now() + timeoutMs
    while (true) {
        if (Date.now() > deadline)
            throw new Error(`session ${id} not ended in ${timeoutMs} ms, last state ${JSON.stringify(state)}`)
        const part = (await getPart(api, id, index, lastId)).data
        if (Array.isArray(part) && part.length) {
            rows.push(...part)
            parts.push(part.length)
            lastId = part[part.length - 1]._id
            if (onPart) await onPart(part, index)
            if (feedback) await sendFeedback(api, id, index + 1)
            index++
            continue
        }
        if (completed)
            break
        state = await getState(api, id)
        states.push(state)
        if (state?.completed) {
            completed = true
            if (state.status === "error")
                break
            continue // one more look: the last part may have been written between the two calls
        }
        await sleep(100)
    }
    return { rows, parts, state, states }
}

async function waitFor(check, timeoutMs = 20000, what = "condition") {
    const deadline = Date.now() + timeoutMs
    while (true) {
        const value = await check()
        if (value)
            return value
        if (Date.now() > deadline)
            throw new Error(`timeout waiting for ${what}`)
        await sleep(100)
    }
}

// the `dimensions` of a survey in maps.js as "obsHR.<key>" paths (same probe as register-light-maps.mjs)
function dimensionPaths(survey) {
    const obsHR = new Proxy({}, { get: (_t, key) => `obsHR.${String(key)}` })
    return maps[survey]({ obsHR }).dimensions
}

// POST /api/map/register as assets/register-light-maps.mjs, for the dataset url (the Source-Connector finds the map
// by description = downloadURL)
async function registerMap(api, survey, description, mappingMode = "light") {
    const paths = dimensionPaths(survey)
    const properties = Object.fromEntries(paths.map(p => [p.replace(/^obsHR\./, ""), { type: "string" }]))
    const body = {
        name: survey + "-" + mappingMode + "-" + Date.now(),
        status: "Under development",
        description,
        map: {
            source: "source", survey: "survey", region: "region", fromUrl: "fromUrl", timestamp: "timestamp",
            dimensions: paths, value: "value", obs: "obs", obsHR: "obsHR", rawDimensions: "rawDimensions"
        },
        sourceDataType: "json",
        config: { NGSI_entity: false, ignoreValidation: true, writers: [], disableAjv: true, mappingReport: true, newSdmxDecode: true, mappingMode },
        dataModel: {
            type: "object",
            properties: {
                source: { type: "string" }, survey: { type: "string" }, region: { type: "string" },
                fromUrl: { type: "string", format: "uri" }, timestamp: { type: "string" }, dimensions: { type: "array" },
                value: { type: "number" },
                obs: { type: "object", properties, additionalProperties: true },
                obsHR: { type: "object", properties, additionalProperties: true },
                rawDimensions: { type: "array", items: { type: "string" } }
            },
            additionalProperties: true,
            $schema: "https://json-schema.org/draft/2020-12/schema"
        },
        sourceDataMinio: {}
    }
    const res = await http.post(api + "/map/register", body)
    if (res.status != 200)
        throw new Error(`map/register answered ${res.status}: ${JSON.stringify(res.data)}`)
    return res.data
}

module.exports = { http, sleep, sourceConnectorBody, startSession, getPart, getState, sendFeedback, readSession, waitFor, registerMap, dimensionPaths }
