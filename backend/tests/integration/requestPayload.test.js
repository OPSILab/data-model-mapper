/* The endpoints whose body is the payload (POST /cleanSchema, /dereferenceSchema, /buildGeoJson): the auth middleware
 * adds config, pilot, email, bucketName and prefix to the body of every request; they must not come back in the
 * response. The GUI shows the schema returned by /cleanSchema in the Schema step and saves it with the mapper: the
 * whole configuration of the mapper (mongo url included) ended up in the schemas saved.
 *   DMM_TEST_MONGO=mongodb://localhost:27077/DataModelMapper_integration_test npm run test:integration
 */
const { describe, it, before, after } = require("node:test")
const assert = require("assert")
const axios = require("axios")
const { connectTestDb, startDmm } = require("./helpers/harness")

const http = axios.create({ validateStatus: () => true, timeout: 30000 })
const ADDED = ["config", "pilot", "email", "bucketName", "prefix"]

const schema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Business demography",
    type: "object",
    properties: { region: { type: "string" }, amount: { type: "number" } },
    required: ["region"]
}

describe("endpoints whose body is the payload: nothing added by auth in the response", function () {
    let dmm

    before(async function () {
        dmm = await startDmm(await connectTestDb())
    })
    after(async function () {
        if (dmm) await dmm.stop()
    })

    it("POST /cleanSchema gives back the schema only", async function () {
        const res = await http.post(dmm.api + "/cleanSchema", schema)
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        for (const field of ADDED) assert.ok(!(field in res.data), `${field} in ${JSON.stringify(res.data).slice(0, 200)}`)
        assert.deepStrictEqual(res.data.properties, schema.properties)
        assert.deepStrictEqual(res.data.required, schema.required)
    })

    it("POST /cleanSchema keeps the schema's own field named like one of them", async function () {
        const own = { ...schema, config: { note: "a field of the schema" } }
        const res = await http.post(dmm.api + "/cleanSchema", own)
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        assert.deepStrictEqual(res.data.config, own.config)
        for (const field of ["pilot", "email", "bucketName", "prefix"]) assert.ok(!(field in res.data), field)
    })

    it("POST /dereferenceSchema gives back the schema only", async function () {
        const res = await http.post(dmm.api + "/dereferenceSchema", schema)
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        const body = JSON.stringify(res.data)
        for (const field of ADDED) assert.ok(!body.includes(`"${field}"`), `${field} in ${body.slice(0, 200)}`)
        assert.ok(body.includes('"region"'))
    })

    it("POST /buildGeoJson: the features of the rows only", async function () {
        const rows = [
            { id: "a", location: { type: "Point", coordinates: [9.19, 45.46] } },
            { id: "b", location: { type: "Point", coordinates: [12.49, 41.9] } },
            { MAPPING_REPORT: { Processed_objects: 2 } }
        ]
        const res = await http.post(dmm.api + "/buildGeoJson", rows)
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        assert.strictEqual(res.data.type, "FeatureCollection")
        assert.strictEqual(res.data.features.length, 2)
        assert.ok(!JSON.stringify(res.data).includes('"pilot"'))
    })
})
