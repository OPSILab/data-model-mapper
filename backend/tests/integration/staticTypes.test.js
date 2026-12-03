/* "static:<value>" with the type of its destination field (src/mapHandler.js staticValue): number / integer give a
 * number, boolean true / false; strings as before. Before, "static:42" on a number field was dropped and
 * "static:true" on a boolean field gave false. A value not of that type stays the string: the mapping report shows
 * the type mismatch. Top level, nested objects, items of typed arrays; with ignoreValidation too.
 *   DMM_TEST_MONGO=mongodb://localhost:27077/DataModelMapper_integration_test npm run test:integration
 */
const { describe, it, before, after } = require("node:test")
const assert = require("assert")
const axios = require("axios")
const { connectTestDb, startDmm } = require("./helpers/harness")

const http = axios.create({ validateStatus: () => true, timeout: 30000 })

const dataModel = {
    type: "object",
    properties: {
        name: { type: "string" },
        amount: { type: "number" },
        count: { type: "integer" },
        active: { type: "boolean" },
        closed: { type: "boolean" },
        code: { type: "string" },
        badAmount: { type: "number" },
        badCount: { type: "integer" },
        badFlag: { type: "boolean" },
        detail: { type: "object", properties: { level: { type: "number" }, enabled: { type: "boolean" }, label: { type: "string" } } },
        values: { type: "array", items: { type: "number" } },
        flags: { type: "array", items: { type: "boolean" } },
        labels: { type: "array", items: { type: "string" } }
    }
}

const map = {
    name: "name",
    amount: "static:42.5",
    count: "static:7",
    active: "static:true",
    closed: "static:FALSE",
    code: "static:42",
    badAmount: "static:abc",
    badCount: "static:7.5",
    badFlag: "static:yes",
    detail: { level: "static:3", enabled: "static:true", label: "static:x" },
    values: ["static:1", "static:2.5", "size"],
    flags: ["static:true", "static:false"],
    labels: ["static:1", "name"],
    targetDataModel: "DataModelTemp"
}

const transform = (api, body) => http.post(api + "/map/transform", {
    sourceDataType: "json",
    sourceData: [{ name: "row1", size: "7" }],
    mapData: map,
    dataModel,
    config: { NGSI_entity: false, mappingReport: true, writers: [] },
    ...body
})

describe("static: values with the type of the destination field", function () {
    let dmm

    before(async function () {
        dmm = await startDmm(await connectTestDb())
    })
    after(async function () {
        if (dmm) await dmm.stop()
    })

    it("number, integer, boolean at top level; strings unchanged", async function () {
        const res = await transform(dmm.api)
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        const [row] = res.data
        assert.strictEqual(row.name, "row1")
        assert.strictEqual(row.amount, 42.5)
        assert.strictEqual(row.count, 7)
        assert.strictEqual(row.active, true)
        assert.strictEqual(row.closed, false)
        assert.strictEqual(row.code, "42")
    })

    it("nested objects and items of typed arrays", async function () {
        const [row] = (await transform(dmm.api)).data
        assert.deepStrictEqual(row.detail, { level: 3, enabled: true, label: "x" })
        assert.deepStrictEqual(row.values, [1, 2.5, 7])
        assert.deepStrictEqual(row.flags, [true, false])
        assert.deepStrictEqual(row.labels, ["1", "row1"])
    })

    it("a value not of the type: not in the output, a type mismatch in the mapping report", async function () {
        const res = await transform(dmm.api)
        const [row, report] = res.data
        for (const field of ["badAmount", "badCount", "badFlag"]) assert.ok(!(field in row), field)
        const reasons = JSON.stringify(report.MAPPING_REPORT.Details.errors)
        assert.match(reasons, /Type mismatch at badAmount: expected number/)
        assert.match(reasons, /Type mismatch at badCount: expected integer/)
        assert.match(reasons, /Type mismatch at badFlag: expected boolean/)
    })

    it("with ignoreValidation the types of the schema given still apply", async function () {
        const res = await transform(dmm.api, {
            mapData: { name: "name", amount: "static:42", active: "static:true", code: "static:42", targetDataModel: "DataModelTemp" },
            config: { NGSI_entity: false, mappingReport: false, writers: [], ignoreValidation: true }
        })
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        const [row] = res.data
        assert.strictEqual(row.amount, 42)
        assert.strictEqual(row.active, true)
        assert.strictEqual(row.code, "42")
    })
})
