/* What the older HTTP tests (assets/tests, run by test-non-mocha.js) need to exist before their request, created in
 * their `pre` so that they do not depend on the state of the mapper's database or on the GUI being started.
 *  - ensureMap(body): registers a map (POST /api/map/register) unless GET /api/map?name= finds it;
 *  - searchAdapterMap(name): the map of the "search adapter" tests, as their expected outputs require it (the same as
 *    "Mapping example with search adapter 3.js", with outputId made of institution + name);
 *  - serverIdSeparator(): the idSeparator of the running mapper, for expected ids made of several fields;
 *  - serveGuiAssets(): http://localhost:12345/assets/... (frontend/src/assets) when nothing listens on 12345 yet, as the
 *    GUI started with ng serve would. Only useful when the mapper runs on this machine, not in Docker.
 */
const fs = require("fs")
const path = require("path")
const http = require("http")
const axios = require("axios")
const config = require("../config")

const api = () => "http://localhost:" + (config.httpPort || 5500) + "/api"
const headers = () => ({ authorization: require("../token") })

async function ensureMap(body) {
    try {
        const found = (await axios.get(api() + "/map", { params: { name: body.name }, headers: headers() })).data
        if (found)
            return found
    } catch (error) {
        if (error.response?.status !== 404)
            throw error
    }
    return (await axios.post(api() + "/map/register", body, { headers: headers() })).data
}

function searchAdapterMap(name) {
    const fields = ["outputId", "title", "language", "description", "content", "contentType", "type"]
    return {
        id: name,
        name,
        status: "Under development",
        description: "map of the search adapter tests (assets/tests)",
        map: {
            outputId: ["institution", "name"],
            title: "static:Search output",
            type: "static:string",
            language: "static:English",
            description: "static:Search output element",
            content: "encode:base64:[\"institution\", \"static:-\", \"name\", \"static:-\", \"degree\", \"static:-\", \"semester\", \"static:-\", \"applicationPeriodFrom\", \"static:-\", \"applicationPeriodTo\"]",
            contentType: "static:text/plain"
        },
        dataModel: {
            schema: "http://json-schema.org/schema#",
            type: "object",
            title: "DataModelTemp",
            properties: Object.fromEntries(fields.map(field => [field, { type: "string" }]))
        },
        sourceDataType: "json",
        config: { NGSI_entity: false }
    }
}

const GUI_ASSETS = path.resolve(__dirname, "../../frontend/src/assets")
const TYPES = { ".json": "application/json", ".csv": "text/csv", ".geojson": "application/geo+json", ".xml": "application/xml" }
let guiServer

function serveGuiAssets(port = 12345) {
    if (guiServer)
        return Promise.resolve()
    return new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            const relative = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/assets\//, "")
            const file = path.resolve(GUI_ASSETS, relative)
            if (!file.startsWith(GUI_ASSETS + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
                res.writeHead(404)
                return res.end("not found")
            }
            res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" })
            fs.createReadStream(file).pipe(res)
        })
        server.once("error", error => {
            if (error.code === "EADDRINUSE") // the GUI (or another copy of this server) is already there
                return resolve()
            reject(error)
        })
        // no host: both IPv4 and IPv6, as "localhost" may resolve to either
        server.listen(port, () => {
            server.unref() // never keeps the test process alive
            guiServer = server
            console.log(`Serving ${GUI_ASSETS} on http://localhost:${port}/assets (the GUI was not running)`)
            resolve()
        })
    })
}

/* idSeparator of the RUNNING mapper (GET /api/config): it joins the fields of an id made of several fields
 * (mapHandler.js, from the server's own config.js, not from the request). The expected outputs of the tests are
 * built from it, so they match the server whatever its configuration (another copy, Docker). undefined if the
 * server cannot tell: the test keeps the value built from the local config.js. */
async function serverIdSeparator() {
    try {
        const separator = (await axios.get(api() + "/config", { headers: headers() })).data?.idSeparator
        return typeof separator === "string" ? separator : undefined
    } catch (error) {
        return undefined
    }
}

module.exports = { ensureMap, searchAdapterMap, serveGuiAssets, serverIdSeparator }
