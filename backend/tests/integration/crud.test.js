/* The CRUD API of mapper records, sources and data models (what the GUI uses to save, load and delete them):
 *   maps:       POST /map/register, GET /maps, GET /map, PUT /map, DELETE /map
 *   sources:    POST /source, GET /source, GET /sources/db, PUT /source, DELETE /source
 *   dataModels: POST /dataModel, GET /dataModel, GET /dataModels, PUT /dataModel, DELETE /dataModel
 * (PUT /source/assign|deAssign and /dataModel/assign|deAssign are disabled in the router: a map references the source /
 * data model of another map by being saved with its sourceDataID / dataModelID.)
 * Standalone sources / data models: saved without mapRef, used by the mapper records saved with their id (PUT /map/source,
 * PUT /map/dataModel), kept when those are deleted; a mapper that switches to another one releases what it used (to
 * another mapper referencing it, or standalone).
 * Statuses: 400 for a request without what it needs, 404 for what does not exist. A source / data model is deleted
 * when no mapper uses it (sourceDataID / dataModelID). Deleting a map deletes the source and the data model it owns,
 * unless another map references them (they pass to that map).
 *   DMM_TEST_MONGO=mongodb://localhost:27077/DataModelMapper_integration_test npm run test:integration
 */
const { describe, it, before, after } = require("node:test")
const assert = require("assert")
const axios = require("axios")
const { connectTestDb, startDmm } = require("./helpers/harness")

const http = axios.create({ validateStatus: () => true, timeout: 30000 })
const q = encodeURIComponent

const schema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Shop",
    type: "object",
    properties: { name: { type: "string" }, size: { type: "number" } }
}
const record = (name, extra = {}) => ({
    name,
    description: "description of " + name,
    status: "Under development",
    map: { name: "name", size: "size" },
    dataModel: schema,
    sourceData: [{ name: "a", size: 1 }],
    sourceDataType: "json",
    config: { delimiter: ";" },
    ...extra
})
const ok = (res, what) => assert.strictEqual(res.status, 200, `${what}: ${res.status} ${JSON.stringify(res.data)}`)
const status = (res, expected, what) => assert.strictEqual(res.status, expected, `${what}: ${res.status} ${JSON.stringify(res.data)}`)

describe("CRUD of mapper records, sources and data models", function () {
    let dmm, api

    before(async function () {
        dmm = await startDmm(await connectTestDb())
        api = dmm.api
    })
    after(async function () {
        if (dmm) await dmm.stop()
    })

    const register = body => http.post(api + "/map/register", body)
    const getMap = id => http.get(`${api}/map?id=${q(id)}`)

    describe("maps", function () {
        let id

        it("POST /map/register creates the record", async function () {
            const res = await register(record("crud-map"))
            ok(res, "register")
            id = res.data._id
            assert.ok(id)
            assert.strictEqual(res.data.name, "crud-map")
        })

        it("POST /map/register: same name 400, no name 400, no schema 400", async function () {
            status(await register(record("crud-map")), 400, "same name")
            status(await register(record(undefined)), 400, "no name")
            status(await register(record("crud-no-schema", { dataModel: undefined })), 400, "no schema")
        })

        it("GET /maps lists it, GET /map by id and by name gives it with its schema", async function () {
            const list = await http.get(api + "/maps")
            ok(list, "maps")
            assert.ok(list.data.some(map => map._id == id && map.name == "crud-map"))
            for (const query of [`id=${q(id)}`, "name=crud-map", "id=crud-map"]) {
                const res = await http.get(`${api}/map?${query}`)
                ok(res, query)
                assert.strictEqual(res.data._id, id)
                assert.deepStrictEqual(res.data.map, { name: "name", size: "size" })
                assert.strictEqual(res.data.dataModel.$schema, schema.$schema)
                assert.deepStrictEqual(res.data.dataModel.properties, schema.properties)
                assert.deepStrictEqual(res.data.config, { delimiter: ";" })
            }
        })

        it("GET /map: no identifier 400, unknown 404", async function () {
            status(await http.get(api + "/map"), 400, "no identifier")
            status(await http.get(`${api}/map?id=${"0".repeat(24)}`), 404, "unknown id")
            status(await http.get(api + "/map?name=nothing-like-this"), 404, "unknown name")
        })

        it("PUT /map modifies it", async function () {
            const res = await http.put(api + "/map", record("crud-map", { description: "changed", status: "Completed", map: { name: "name" } }))
            ok(res, "modify")
            const map = (await getMap(id)).data
            assert.strictEqual(map.description, "changed")
            assert.strictEqual(map.status, "Completed")
            assert.deepStrictEqual(map.map, { name: "name" })
        })

        it("PUT /map: no name 400, unknown 404", async function () {
            status(await http.put(api + "/map", record(undefined)), 400, "no name")
            status(await http.put(api + "/map", record("crud-unknown-map")), 404, "unknown")
        })

        it("DELETE /map deletes it; again 404; no identifier 400", async function () {
            ok(await http.delete(`${api}/map?id=${q(id)}`), "delete")
            status(await getMap(id), 404, "after delete")
            status(await http.delete(`${api}/map?id=${q(id)}`), 404, "again")
            status(await http.delete(api + "/map"), 400, "no identifier")
        })

        it("DELETE /map by name", async function () {
            ok(await register(record("crud-map-by-name")), "register")
            ok(await http.delete(api + "/map?name=crud-map-by-name"), "delete by name")
            status(await http.get(api + "/map?name=crud-map-by-name"), 404, "after delete")
        })
    })

    describe("sources and data models of a map", function () {
        let mapId, sourceId, dataModelId

        before(async function () {
            const res = await register(record("crud-owner"))
            ok(res, "register owner")
            mapId = res.data._id
        })

        it("POST /source and POST /dataModel: saved and linked to the map", async function () {
            const source = await http.post(api + "/source", { name: "crud-source", source: [{ name: "b", size: 2 }], mapRef: mapId })
            ok(source, "source")
            sourceId = source.data._id
            const dataModel = await http.post(api + "/dataModel", { name: "crud-schema", dataModel: schema, mapRef: mapId })
            ok(dataModel, "dataModel")
            dataModelId = dataModel.data._id
            const map = (await getMap(mapId)).data
            assert.strictEqual(map.sourceDataID, sourceId)
            assert.strictEqual(map.dataModelID, dataModelId)
        })

        it("POST /source and /dataModel: no name, no content 400, unknown map 404; a second one for the same map 400", async function () {
            status(await http.post(api + "/source", { source: [{}], mapRef: mapId }), 400, "source without name")
            status(await http.post(api + "/source", { name: "crud-x", mapRef: mapId }), 400, "source without content")
            status(await http.post(api + "/source", { name: "crud-x", source: [{}], mapRef: "0".repeat(24) }), 404, "source of an unknown map")
            status(await http.post(api + "/source", { name: "crud-source-2", source: [{}], mapRef: mapId }), 400, "second source")
            status(await http.post(api + "/dataModel", { dataModel: schema, mapRef: mapId }), 400, "schema without name")
            status(await http.post(api + "/dataModel", { name: "crud-x", mapRef: mapId }), 400, "schema without content")
            status(await http.post(api + "/dataModel", { name: "crud-x", dataModel: schema, mapRef: "0".repeat(24) }), 404, "schema of an unknown map")
            status(await http.post(api + "/dataModel", { name: "crud-schema-2", dataModel: schema, mapRef: mapId }), 400, "second schema")
        })

        it("GET /source and GET /dataModel by id, name and map; the lists", async function () {
            for (const query of [`id=${q(sourceId)}`, "name=crud-source", `mapRef=${q(mapId)}`]) {
                const res = await http.get(`${api}/source?${query}`)
                ok(res, "source " + query)
                assert.strictEqual(res.data._id, sourceId)
                assert.deepStrictEqual(res.data.source, [{ name: "b", size: 2 }])
            }
            for (const query of [`id=${q(dataModelId)}`, "name=crud-schema", `mapRef=${q(mapId)}`]) {
                const res = await http.get(`${api}/dataModel?${query}`)
                ok(res, "dataModel " + query)
                assert.strictEqual(res.data._id, dataModelId)
                assert.strictEqual(res.data.dataModel.$schema, schema.$schema)
            }
            const sources = await http.get(api + "/sources/db")
            ok(sources, "sources")
            assert.ok(sources.data.some(source => source._id == sourceId))
            const dataModels = await http.get(api + "/dataModels")
            ok(dataModels, "dataModels")
            assert.ok(dataModels.data.some(dataModel => dataModel._id == dataModelId))
        })

        it("GET /source and /dataModel: no identifier 400, unknown 404", async function () {
            status(await http.get(api + "/source"), 400, "source without identifier")
            status(await http.get(api + "/source?name=nothing-like-this"), 404, "unknown source")
            status(await http.get(api + "/dataModel"), 400, "dataModel without identifier")
            status(await http.get(api + "/dataModel?name=nothing-like-this"), 404, "unknown dataModel")
        })

        it("PUT /source and PUT /dataModel modify them; CSV text as source", async function () {
            ok(await http.put(api + "/source", { name: "crud-source", source: "name;size\nc;3", mapRef: mapId }), "modify source")
            const source = (await http.get(`${api}/source?mapRef=${q(mapId)}`)).data
            assert.strictEqual(source.sourceCSV, "name;size\nc;3")
            const changed = { ...schema, title: "Shop changed" }
            ok(await http.put(api + "/dataModel", { name: "crud-schema", dataModel: changed, mapRef: mapId }), "modify dataModel")
            const dataModel = (await http.get(`${api}/dataModel?mapRef=${q(mapId)}`)).data
            assert.strictEqual(dataModel.dataModel.title, "Shop changed")
            assert.strictEqual(dataModel.dataModel.$schema, schema.$schema)
        })

        it("PUT /source and /dataModel: no name or content 400", async function () {
            status(await http.put(api + "/source", { source: [{}], mapRef: mapId }), 400, "source without name")
            status(await http.put(api + "/source", { name: "crud-source", mapRef: mapId }), 400, "source without content")
            status(await http.put(api + "/dataModel", { dataModel: schema, mapRef: mapId }), 400, "dataModel without name")
            status(await http.put(api + "/dataModel", { name: "crud-schema", mapRef: mapId }), 400, "dataModel without content")
            status(await http.put(api + "/source", { name: "crud-unknown", source: [{}] }), 404, "unknown source")
            status(await http.put(api + "/dataModel", { name: "crud-unknown", dataModel: schema }), 404, "unknown dataModel")
        })

        it("DELETE /source and /dataModel used by a mapper: 400 (delete the mapper first); unknown 404; no identifier 400", async function () {
            status(await http.delete(`${api}/source?id=${q(sourceId)}`), 400, "source of a map")
            status(await http.delete(`${api}/dataModel?id=${q(dataModelId)}`), 400, "dataModel of a map")
            status(await http.delete(`${api}/source?id=${"0".repeat(24)}`), 404, "unknown source")
            status(await http.delete(`${api}/dataModel?id=${"0".repeat(24)}`), 404, "unknown dataModel")
            status(await http.delete(api + "/source"), 400, "source without identifier")
            status(await http.delete(api + "/dataModel"), 400, "dataModel without identifier")
        })

        it("DELETE /source and /dataModel no longer used by a mapper (its mapper uses others now): deleted", async function () {
            const switching = await register(record("crud-switch"))
            ok(switching, "register")
            const switchId = switching.data._id
            const ownSource = await http.post(api + "/source", { name: "crud-switch-source", source: [{ name: "s" }], mapRef: switchId })
            ok(ownSource, "own source")
            const ownDataModel = await http.post(api + "/dataModel", { name: "crud-switch-schema", dataModel: schema, mapRef: switchId })
            ok(ownDataModel, "own dataModel")
            status(await http.delete(`${api}/source?id=${q(ownSource.data._id)}`), 400, "used")
            ok(await http.put(api + "/map", record("crud-switch", { sourceDataID: sourceId, dataModelID: dataModelId })), "use the others")
            ok(await http.delete(`${api}/source?id=${q(ownSource.data._id)}`), "source not used")
            ok(await http.delete(`${api}/dataModel?id=${q(ownDataModel.data._id)}`), "dataModel not used")
            status(await http.get(`${api}/source?id=${q(ownSource.data._id)}`), 404, "source deleted")
            status(await http.get(`${api}/dataModel?id=${q(ownDataModel.data._id)}`), 404, "dataModel deleted")
            const used = await http.delete(`${api}/source?id=${q(sourceId)}`)
            status(used, 400, "used by two")
            assert.match(JSON.stringify(used.data), /crud-owner/)
            assert.match(JSON.stringify(used.data), /crud-switch/)
            ok(await http.put(api + "/map", record("crud-switch")), "stop using")
            ok(await http.delete(`${api}/map?id=${q(switchId)}`), "delete")
        })

        // (PUT /source/assign and the others are disabled in the router: a map references a source / data model by
        // being saved with its id)
        it("PUT /map with the source and the data model of another map: it references them; without them it stops", async function () {
            const other = await register(record("crud-other"))
            ok(other, "register other")
            const otherId = other.data._id
            const sharing = record("crud-other", { sourceDataID: sourceId, dataModelID: dataModelId })
            ok(await http.put(api + "/map", sharing), "reference")
            assert.deepStrictEqual((await http.get(`${api}/source?id=${q(sourceId)}`)).data.isAlsoReferencedBy, [otherId])
            assert.deepStrictEqual((await http.get(`${api}/dataModel?id=${q(dataModelId)}`)).data.isAlsoReferencedBy, [otherId])
            ok(await http.put(api + "/map", sharing), "again: not referenced twice")
            assert.deepStrictEqual((await http.get(`${api}/source?id=${q(sourceId)}`)).data.isAlsoReferencedBy, [otherId])
            // modifying the source / data model keeps who references them
            // the answer: the record saved, with the mapper records the change applies to
            const modified = await http.put(api + "/source", { name: "crud-source", source: "name;size\nc;3", mapRef: mapId })
            ok(modified, "modify source")
            assert.strictEqual(modified.data.sourceCSV, "name;size\nc;3")
            assert.deepStrictEqual(modified.data.usedBy.map(map => map.name).sort(), ["crud-other", "crud-owner"])
            const modifiedSchema = await http.put(api + "/dataModel", { name: "crud-schema", dataModel: schema, mapRef: mapId })
            ok(modifiedSchema, "modify dataModel")
            assert.deepStrictEqual(modifiedSchema.data.usedBy.map(map => map._id).sort(), [mapId, otherId].sort())
            assert.deepStrictEqual((await http.get(`${api}/source?id=${q(sourceId)}`)).data.isAlsoReferencedBy, [otherId])
            assert.deepStrictEqual((await http.get(`${api}/dataModel?id=${q(dataModelId)}`)).data.isAlsoReferencedBy, [otherId])
            ok(await http.put(api + "/map", record("crud-other")), "stop referencing")
            assert.deepStrictEqual((await http.get(`${api}/source?id=${q(sourceId)}`)).data.isAlsoReferencedBy, [])
            assert.deepStrictEqual((await http.get(`${api}/dataModel?id=${q(dataModelId)}`)).data.isAlsoReferencedBy, [])
            status(await http.put(api + "/map", record("crud-other", { sourceDataID: "0".repeat(24) })), 404, "unknown source")
            status(await http.put(api + "/map", record("crud-other", { dataModelID: "nothing" })), 404, "unknown dataModel")
            ok(await http.delete(`${api}/map?id=${q(otherId)}`), "delete other")
            // still there: the other map did not own them
            ok(await http.get(`${api}/source?id=${q(sourceId)}`), "source kept")
        })

        it("DELETE /map: a source / data model referenced by another map passes to it", async function () {
            const heir = await register(record("crud-heir", { sourceDataID: sourceId, dataModelID: dataModelId }))
            ok(heir, "register heir")
            const heirId = heir.data._id
            assert.deepStrictEqual((await http.get(`${api}/source?id=${q(sourceId)}`)).data.isAlsoReferencedBy, [heirId])
            assert.deepStrictEqual((await http.get(`${api}/dataModel?id=${q(dataModelId)}`)).data.isAlsoReferencedBy, [heirId])
            status(await register(record("crud-orphan", { sourceDataID: "0".repeat(24) })), 404, "register with an unknown source")
            status(await register(record("crud-orphan", { dataModelID: "0".repeat(24) })), 404, "register with an unknown dataModel")
            status(await http.get(api + "/map?name=crud-orphan"), 404, "not kept")
            ok(await http.delete(`${api}/map?id=${q(mapId)}`), "delete owner")
            const source = await http.get(`${api}/source?id=${q(sourceId)}`)
            ok(source, "source kept")
            assert.strictEqual(source.data.mapRef, heirId)
            const dataModel = await http.get(`${api}/dataModel?id=${q(dataModelId)}`)
            ok(dataModel, "dataModel kept")
            assert.strictEqual(dataModel.data.mapRef, heirId)
            mapId = heirId
        })

        it("DELETE /map: its own source and data model are deleted with it", async function () {
            ok(await http.delete(`${api}/map?id=${q(mapId)}`), "delete heir")
            status(await http.get(`${api}/source?id=${q(sourceId)}`), 404, "source after delete")
            status(await http.get(`${api}/dataModel?id=${q(dataModelId)}`), 404, "dataModel after delete")
        })
    })
    describe("standalone sources and data models (without mapRef)", function () {
        const get = async (kind, id) => (await http.get(`${api}/${kind}?id=${q(id)}`)).data
        let mapId, ownSourceId, ownSchemaId, sourceId, schemaId

        before(async function () {
            const res = await register(record("crud-standalone-user"))
            ok(res, "register")
            mapId = res.data._id
            ownSourceId = (await http.post(api + "/source", { name: "crud-own-source", source: [{ name: "o" }], mapRef: mapId })).data._id
            ownSchemaId = (await http.post(api + "/dataModel", { name: "crud-own-schema", dataModel: schema, mapRef: mapId })).data._id
        })

        it("POST /source and /dataModel without mapRef: saved standalone; their name is unique", async function () {
            const source = await http.post(api + "/source", { name: "crud-standalone", source: "name;size\nx;1" })
            ok(source, "source")
            sourceId = source.data._id
            assert.strictEqual(source.data.mapRef, undefined)
            const dataModel = await http.post(api + "/dataModel", { name: "crud-standalone-schema", dataModel: { ...schema, title: "v2" } })
            ok(dataModel, "dataModel")
            schemaId = dataModel.data._id
            status(await http.post(api + "/source", { name: "crud-standalone", source: [{}] }), 400, "same name")
            status(await http.post(api + "/source", { name: "crud-own-source", source: [{}] }), 400, "name of the source of a mapper")
            status(await http.post(api + "/dataModel", { name: "crud-standalone-schema", dataModel: schema }), 400, "same schema name")
        })

        it("PUT /source and /dataModel with _id: the content changes, the mapRef stays (none, or the owner)", async function () {
            ok(await http.put(api + "/source", { _id: sourceId, name: "crud-standalone", source: "name;size\ny;2" }), "standalone source")
            const standalone = await get("source", sourceId)
            assert.strictEqual(standalone.sourceCSV, "name;size\ny;2")
            assert.strictEqual(standalone.mapRef, undefined)
            ok(await http.put(api + "/source", { _id: ownSourceId, name: "crud-own-source", source: [{ name: "o2" }] }), "own source")
            const own = await get("source", ownSourceId)
            assert.deepStrictEqual(own.source, [{ name: "o2" }])
            assert.strictEqual(own.mapRef, mapId)
            ok(await http.put(api + "/dataModel", { _id: schemaId, name: "crud-standalone-schema", dataModel: { ...schema, title: "v3" } }), "standalone schema")
            assert.strictEqual((await get("dataModel", schemaId)).dataModel.title, "v3")
            status(await http.put(api + "/source", { _id: sourceId, name: "crud-own-source", source: [{}] }), 400, "renamed as another source")
            status(await http.put(api + "/source", { _id: "0".repeat(24), name: "x", source: [{}] }), 404, "unknown _id")
        })

        it("PUT /map/source and /map/dataModel: the mapper uses them; its own ones become standalone", async function () {
            const used = await http.put(api + "/map/source", { mapRef: mapId, sourceDataID: sourceId })
            ok(used, "use source")
            assert.strictEqual(used.data.sourceDataID, sourceId)
            assert.strictEqual(used.data.sourceDataType, "csv")
            ok(await http.put(api + "/map/dataModel", { mapRef: mapId, dataModelID: schemaId }), "use schema")
            const map = (await http.get(`${api}/map?id=${q(mapId)}`)).data
            assert.strictEqual(map.dataModelID, schemaId)
            assert.strictEqual(map.dataModel, undefined)
            assert.deepStrictEqual((await get("source", sourceId)).isAlsoReferencedBy, [mapId])
            assert.deepStrictEqual((await get("dataModel", schemaId)).isAlsoReferencedBy, [mapId])
            // what it used: released, standalone, deletable
            assert.strictEqual((await get("source", ownSourceId)).mapRef, undefined)
            assert.strictEqual((await get("dataModel", ownSchemaId)).mapRef, undefined)
            status(await http.put(api + "/map/source", { mapRef: mapId, sourceDataID: "0".repeat(24) }), 404, "unknown source")
            status(await http.put(api + "/map/dataModel", { mapRef: "0".repeat(24), dataModelID: schemaId }), 404, "unknown map")
            status(await http.put(api + "/map/source", { mapRef: mapId }), 400, "no source")
            // the transform with the mapper record reads the standalone source
            const out = await http.post(api + "/map/transform", { mapID: mapId, config: { NGSI_entity: false, writers: [] } })
            ok(out, "transform")
            assert.strictEqual(out.data[0].name, "y")
        })

        it("the editor: the source of the record first (PUT by mapRef), then the record with its id: kept", async function () {
            const keeper = await register(record("crud-keeper"))
            const keeperId = keeper.data._id
            const own = (await http.post(api + "/source", { name: "crud-keeper-source", source: [{ name: "k" }], mapRef: keeperId })).data
            const saved = await http.put(api + "/source", { name: "crud-keeper", source: [{ name: "k2" }], mapRef: keeperId })
            ok(saved, "source first")
            assert.strictEqual(saved.data._id, own._id)
            ok(await http.put(api + "/map", record("crud-keeper", { sourceDataID: saved.data._id })), "then the record")
            const source = await get("source", own._id)
            assert.strictEqual(source.mapRef, keeperId)
            assert.deepStrictEqual(source.source, [{ name: "k2" }])
            assert.strictEqual((await http.get(`${api}/map?id=${q(keeperId)}`)).data.sourceDataID, own._id)
            // a record saved without source no longer uses it: released, standalone
            ok(await http.put(api + "/map", record("crud-keeper")), "without source")
            assert.strictEqual((await get("source", own._id)).mapRef, undefined)
            ok(await http.delete(`${api}/map?id=${q(keeperId)}`), "delete")
            ok(await http.get(`${api}/source?id=${q(own._id)}`), "standalone: kept")
            ok(await http.delete(`${api}/source?id=${q(own._id)}`), "deleted from the sources")
        })

        it("PUT /source of a mapper without a source of its own (it uses a standalone one): a new one, its own", async function () {
            ok(await http.put(api + "/source", { name: "crud-standalone-user", source: [{ name: "n" }], mapRef: mapId }), "put")
            const map = (await http.get(`${api}/map?id=${q(mapId)}`)).data
            assert.notStrictEqual(map.sourceDataID, sourceId)
            const created = await get("source", map.sourceDataID)
            assert.strictEqual(created.mapRef, mapId)
            assert.deepStrictEqual((await get("source", sourceId)).isAlsoReferencedBy, [], "the standalone one no longer referenced")
        })

        it("released to another mapper referencing it, not standalone", async function () {
            const a = (await register(record("crud-release-a"))).data._id
            const b = (await register(record("crud-release-b"))).data._id
            const own = (await http.post(api + "/source", { name: "crud-release-source", source: [{}], mapRef: a })).data._id
            ok(await http.put(api + "/map/source", { mapRef: b, sourceDataID: own }), "b uses it")
            ok(await http.put(api + "/map/source", { mapRef: a, sourceDataID: sourceId }), "a uses another one")
            const released = await get("source", own)
            assert.strictEqual(released.mapRef, b)
            assert.deepStrictEqual(released.isAlsoReferencedBy, [])
            ok(await http.delete(`${api}/map?id=${q(a)}`), "delete a")
            ok(await http.delete(`${api}/map?id=${q(b)}`), "delete b")
            status(await http.get(`${api}/source?id=${q(own)}`), 404, "deleted with its new owner")
        })

        it("the editor saving a new version only for its record: the version used, then the record with its id", async function () {
            const a = (await register(record("crud-editor-a"))).data._id
            const b = (await register(record("crud-editor-b"))).data._id
            const shared = (await http.post(api + "/source", { name: "crud-editor-source", source: [{ name: "s" }], mapRef: a })).data._id
            ok(await http.put(api + "/map/source", { mapRef: b, sourceDataID: shared }), "b uses it too")
            // as the save dialog of the editor: POST of the version, PUT /map/source, then the record with its id
            const version = (await http.post(api + "/source", { name: "crud-editor-a v2", source: [{ name: "v2" }] })).data._id
            ok(await http.put(api + "/map/source", { mapRef: a, sourceDataID: version }), "uses the version")
            // (the editor sends the record without the source inline when it saves the source)
            ok(await http.put(api + "/map", record("crud-editor-a", { sourceDataID: version, sourceData: undefined })), "record")
            const original = await get("source", shared)
            assert.strictEqual(original.mapRef, b, "the original passes to b, which uses it")
            assert.deepStrictEqual(original.source, [{ name: "s" }])
            assert.strictEqual((await http.get(`${api}/map?id=${q(b)}`)).data.sourceDataID, shared)
            const mapA = (await http.get(`${api}/map?id=${q(a)}`)).data
            assert.strictEqual(mapA.sourceDataID, version)
            assert.strictEqual(mapA.sourceData, undefined)
            for (const id of [a, b]) ok(await http.delete(`${api}/map?id=${q(id)}`), "delete")
            ok(await http.delete(`${api}/source?id=${q(version)}`), "delete the version")
        })

        it("deleting a mapper keeps the standalone ones it used; then they can be deleted", async function () {
            ok(await http.delete(`${api}/map?id=${q(mapId)}`), "delete the mapper")
            const standalone = await get("source", sourceId)
            assert.strictEqual(standalone._id, sourceId)
            assert.deepStrictEqual(standalone.isAlsoReferencedBy, [])
            assert.strictEqual((await get("dataModel", schemaId))._id, schemaId)
            for (const id of [sourceId, ownSourceId]) ok(await http.delete(`${api}/source?id=${q(id)}`), "delete source " + id)
            for (const id of [schemaId, ownSchemaId]) ok(await http.delete(`${api}/dataModel?id=${q(id)}`), "delete schema " + id)
        })
    })
})
