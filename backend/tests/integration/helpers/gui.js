/* The Data Model Mapper GUI (frontend/src/app/pages/data-model-mapper: dmm.service.ts, dmm.component.ts) as a client:
 *  - POST /api/map/transform?streamMode=true, multipart with one field "file" = the JSON body (formDataBuilder);
 *  - then an EventSource on GET /api/report?authorization=<token>&id=<id>: every event is `data: <json>`, the GUI shows
 *    `message` in the output editor and closes on `close`.
 * readEvents parses the stream as an EventSource does (field "data", events separated by a blank line) and keeps
 * what an EventSource would drop, so malformed output shows up in the tests.
 */
const http = require("http")
const FormData = require("form-data")
const { http: client } = require("./client")

function formDataBuilder(body) {
    const form = new FormData()
    form.append("file", JSON.stringify(body))
    return form
}

async function transform(api, body, { streamMode = true } = {}) {
    const form = formDataBuilder(body)
    return client.post(api + "/map/transform" + (streamMode ? "?streamMode=true" : ""), form, { headers: form.getHeaders() })
}

// { events: [parsed data of each well-formed event], malformed: [raw blocks an EventSource cannot read], raw }
function readEvents(api, id, token = "test-token", timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
        const req = http.get(`${api}/report?authorization=${encodeURIComponent(token)}&id=${encodeURIComponent(id)}`, res => {
            let raw = ""
            res.setEncoding("utf8")
            res.on("data", chunk => raw += chunk)
            res.on("end", () => {
                const events = [], malformed = []
                for (const block of raw.split("\n\n").filter(block => block.length)) {
                    const lines = block.split("\n")
                    if (!lines.every(line => line.startsWith("data: ") || line.startsWith("data:")))
                        malformed.push(block)
                    else
                        try {
                            events.push(JSON.parse(lines.map(line => line.replace(/^data: ?/, "")).join("\n")))
                        } catch {
                            malformed.push(block)
                        }
                }
                resolve({ events, malformed, raw, headers: res.headers })
            })
        })
        req.on("error", reject)
        req.setTimeout(timeoutMs, () => req.destroy(new Error("SSE timeout")))
    })
}

module.exports = { formDataBuilder, transform, readEvents }
