/* POST /map/transform in no schema mode (config.noSchema): with the map's targetDataModel "DataModelTemp" (always sent
 * by the GUI) and no schema, the schema of no schema mode is used. It was a 400 "Incorrect target Data Model name:
 * DataModelTemp", answered by utils/process.js; the controller then tried to answer again (ERR_HTTP_HEADERS_SENT) and
 * that stopped the whole mapper: the next request found it down.
 *   DMM_TEST_MONGO=mongodb://localhost:27077/DataModelMapper_integration_test npm run test:integration
 */
const { describe, it, before, after } = require("node:test")
const assert = require("assert")
const axios = require("axios")
const { connectTestDb, startDmm } = require("./helpers/harness")

const http = axios.create({ validateStatus: () => true, timeout: 30000 })

const body = (mapData, config = {}, extra = {}) => ({
    sourceDataType: "json",
    sourceData: [{ name: "row1", size: "7" }, { name: "row2", size: "8" }],
    mapData,
    config: { NGSI_entity: false, mappingReport: false, writers: [], ...config },
    ...extra
})

describe("no schema mode", function () {
    let dmm

    before(async function () {
        dmm = await startDmm(await connectTestDb())
    })
    after(async function () {
        if (dmm) await dmm.stop()
    })

    it("noSchema with targetDataModel DataModelTemp, as the GUI sends it: the rows mapped", async function () {
        const res = await http.post(dmm.api + "/map/transform",
            body({ name: "name", size: "size", kind: "static:shop", targetDataModel: "DataModelTemp" }, { noSchema: true }))
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        assert.deepStrictEqual(res.data, [{ name: "row1", size: "7", kind: "shop" }, { name: "row2", size: "8", kind: "shop" }])
    })

    it("twice in a row, then with an empty schema and no targetDataModel: the mapper keeps answering", async function () {
        const again = await http.post(dmm.api + "/map/transform", body({ name: "name", targetDataModel: "DataModelTemp" }, { noSchema: true }))
        assert.strictEqual(again.status, 200, JSON.stringify(again.data))
        const res = await http.post(dmm.api + "/map/transform", body({ name: "name" }, { noSchema: true }, { dataModel: {} }))
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        assert.deepStrictEqual(res.data, [{ name: "row1" }, { name: "row2" }])
    })
})
