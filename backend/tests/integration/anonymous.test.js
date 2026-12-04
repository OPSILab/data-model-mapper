/* With the login enabled and authConfig.allowAnonymous: the requests without a token are a guest. The guest sees the
 * records "shared" only (those of the login disabled), saves / modifies / deletes nothing (401) and transforms without
 * writers; each user logged in sees his own records and the shared ones, modifies / deletes only his own (403 for a
 * shared one), not those of the others, also by id in a transform. A user shares his sources / data models with the
 * others (PUT /source/share, /dataModel/share): read only for them. A token that is not valid is still a 401.
 * (src/server/api/middlewares/auth.js)
 *   DMM_TEST_MONGO=mongodb://localhost:27077/DataModelMapper_integration_test npm run test:integration
 */
const { describe, it, before, after } = require("node:test")
const assert = require("assert")
const crypto = require("crypto")
const axios = require("axios")
const jwt = require("jsonwebtoken")
const mongoose = require("mongoose")
const { connectTestDb, startDmm } = require("./helpers/harness")

const http = axios.create({ validateStatus: () => true, timeout: 30000 })
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 })
const token = email => jwt.sign({ azp: "dmm-test", email, preferred_username: email }, privateKey.export({ type: "pkcs8", format: "pem" }),
    { algorithm: "RS256", expiresIn: "1h" })
// publicKeys too: the one of config.js, when there, wins over publicKey
const PEM = publicKey.export({ type: "spki", format: "pem" })
const as = email => ({ headers: email ? { Authorization: "Bearer " + token(email) } : {} })

const schema = { type: "object", properties: { name: { type: "string" } } }
const record = name => ({ name, map: { name: "name" }, dataModel: schema, sourceData: [{ name: "x" }], sourceDataType: "json", config: {} })

describe("guests (allowAnonymous) and users: each one sees his own records", function () {
    let dmm, api, sharedId, aliceId, sharedSourceId

    before(async function () {
        const mongoUrl = await connectTestDb()
        // a record of the login disabled ("shared") and one of bob, straight in the database
        sharedId = (await mongoose.connection.collection("maps").insertOne({ ...record("shared-map"), user: "shared" })).insertedId.toString()
        sharedSourceId = (await mongoose.connection.collection("sources").insertOne({ name: "shared-source", source: [{ name: "s" }], user: "shared" })).insertedId.toString()
        await mongoose.connection.collection("maps").insertOne({ ...record("bob-map"), user: "bob@example.org" })
        dmm = await startDmm(mongoUrl, {
            authConfig: { disableAuth: false, allowAnonymous: true, clientId: "dmm-test", publicKey: PEM, publicKeys: [PEM], introspect: false }
        })
        api = dmm.api
    })
    after(async function () {
        if (dmm) await dmm.stop()
    })

    it("a user saves his records and sees them and the shared ones (not those of the others)", async function () {
        const saved = await http.post(api + "/map/register", record("alice-map"), as("alice@example.org"))
        assert.strictEqual(saved.status, 200, JSON.stringify(saved.data))
        aliceId = saved.data._id
        const maps = await http.get(api + "/maps", as("alice@example.org"))
        assert.strictEqual(maps.status, 200)
        assert.deepStrictEqual(maps.data.map(map => map.name).sort(), ["alice-map", "shared-map"])
        assert.strictEqual((await http.get(`${api}/map?id=${sharedId}`, as("alice@example.org"))).status, 200)
        assert.strictEqual((await http.get(api + "/map?name=bob-map", as("alice@example.org"))).status, 404)
        assert.deepStrictEqual((await http.get(api + "/sources/db", as("alice@example.org"))).data.map(source => source.name), ["shared-source"])
    })

    it("a user does not modify or delete a shared record (403), he saves a copy of his own; he uses a shared source", async function () {
        const alice = as("alice@example.org")
        assert.strictEqual((await http.put(api + "/map", record("shared-map"), alice)).status, 403)
        assert.strictEqual((await http.delete(`${api}/map?id=${sharedId}`, alice)).status, 403)
        assert.strictEqual((await http.put(api + "/source", { _id: sharedSourceId, name: "shared-source", source: [{}] }, alice)).status, 403)
        assert.strictEqual((await http.delete(`${api}/source?id=${sharedSourceId}`, alice)).status, 403)
        // a copy with the same name: his own, the one he gets by name
        const copy = await http.post(api + "/map/register", record("shared-map"), alice)
        assert.strictEqual(copy.status, 200, JSON.stringify(copy.data))
        assert.strictEqual((await http.get(api + "/map?name=shared-map", alice)).data._id, copy.data._id)
        assert.strictEqual((await http.get(api + "/map?name=shared-map")).data._id, sharedId, "the guest gets the shared one")
        const used = await http.put(api + "/map/source", { mapRef: aliceId, sourceDataID: sharedSourceId }, alice)
        assert.strictEqual(used.status, 200, JSON.stringify(used.data))
        assert.strictEqual(used.data.sourceDataID, sharedSourceId)
        assert.strictEqual((await http.delete(`${api}/map?id=${copy.data._id}`, alice)).status, 200)
    })

    it("a user shares his source with the others: they see it and use it, read only; not shared any more when unused", async function () {
        const alice = as("alice@example.org"), bob = as("bob@example.org")
        const bobMap = (await http.post(api + "/map/register", record("bob-own"), bob)).data
        const bobSource = (await http.post(api + "/source", { name: "bob-source", source: [{ name: "from-bob" }], mapRef: bobMap._id }, bob)).data
        // private: alice neither sees it nor uses it, also by id in a transform
        assert.ok(!(await http.get(api + "/sources/db", alice)).data.some(source => source._id == bobSource._id))
        assert.strictEqual((await http.put(api + "/map/source", { mapRef: aliceId, sourceDataID: bobSource._id }, alice)).status, 404)
        const stolen = await http.post(api + "/map/transform", { sourceDataType: "json", sourceDataID: bobSource._id, mapData: { name: "name", targetDataModel: "DataModelTemp" }, dataModel: schema, config: { writers: [] } }, alice)
        assert.notStrictEqual(stolen.status, 200, "a private source of another user, by id")
        assert.notStrictEqual((await http.post(api + "/map/transform", { mapID: bobMap._id, config: { writers: [] } }, alice)).status, 200, "a private map of another user, by id")
        // shared by bob
        assert.strictEqual((await http.put(api + "/source/share", { _id: bobSource._id, shared: true }, alice)).status, 404, "only bob shares it")
        assert.strictEqual((await http.put(api + "/source/share", { _id: bobSource._id, shared: true })).status, 401, "not a guest")
        const shared = await http.put(api + "/source/share", { _id: bobSource._id, shared: true }, bob)
        assert.strictEqual(shared.status, 200, JSON.stringify(shared.data))
        assert.strictEqual(shared.data.sharedWithUsers, true)
        const seen = (await http.get(api + "/sources/db", alice)).data.find(source => source._id == bobSource._id)
        assert.strictEqual(seen?.own, false)
        assert.ok((await http.get(api + "/sources/db")).data.some(source => source._id == bobSource._id), "the guests see it too")
        assert.strictEqual((await http.put(api + "/source", { _id: bobSource._id, name: "bob-source", source: [{}] }, alice)).status, 403)
        assert.strictEqual((await http.delete(`${api}/source?id=${bobSource._id}`, alice)).status, 403)
        assert.strictEqual((await http.put(api + "/map/source", { mapRef: aliceId, sourceDataID: bobSource._id }, alice)).status, 200)
        const out = await http.post(api + "/map/transform", { mapID: aliceId, config: { NGSI_entity: false, writers: [] } }, alice)
        assert.strictEqual(out.status, 200, JSON.stringify(out.data))
        assert.strictEqual(out.data[0].name, "from-bob")
        // bob modifies it: still shared; he cannot stop sharing it while alice uses it
        assert.strictEqual((await http.put(api + "/source", { _id: bobSource._id, name: "bob-source", source: [{ name: "from-bob-2" }] }, bob)).data.sharedWithUsers, true)
        const blocked = await http.put(api + "/source/share", { _id: bobSource._id, shared: false }, bob)
        assert.strictEqual(blocked.status, 400)
        assert.match(JSON.stringify(blocked.data), /alice-map/)
        assert.strictEqual((await http.put(api + "/map/source", { mapRef: aliceId, sourceDataID: sharedSourceId }, alice)).status, 200, "alice uses another one")
        assert.strictEqual((await http.put(api + "/source/share", { _id: bobSource._id, shared: false }, bob)).status, 200)
        assert.ok(!(await http.get(api + "/sources/db", alice)).data.some(source => source._id == bobSource._id))
        assert.strictEqual((await http.delete(`${api}/map?id=${bobMap._id}`, bob)).status, 200)
    })

    it("a user shares his schema the same way", async function () {
        const bob = as("bob@example.org"), alice = as("alice@example.org")
        const dataModel = (await http.post(api + "/dataModel", { name: "bob-schema", dataModel: schema }, bob)).data
        assert.ok(!(await http.get(api + "/dataModels", alice)).data.some(item => item._id == dataModel._id))
        assert.strictEqual((await http.put(api + "/dataModel/share", { _id: dataModel._id, shared: true }, bob)).status, 200)
        assert.strictEqual((await http.get(api + "/dataModels", alice)).data.find(item => item._id == dataModel._id)?.own, false)
        assert.strictEqual((await http.get(api + "/dataModels", bob)).data.find(item => item._id == dataModel._id)?.own, true)
        assert.strictEqual((await http.put(api + "/dataModel/share", { _id: sharedSourceId, shared: true }, bob)).status, 404)
        assert.strictEqual((await http.delete(`${api}/dataModel?id=${dataModel._id}`, alice)).status, 403)
        assert.strictEqual((await http.delete(`${api}/dataModel?id=${dataModel._id}`, bob)).status, 200)
    })

    it("a guest sees only the shared records", async function () {
        const maps = await http.get(api + "/maps")
        assert.strictEqual(maps.status, 200, JSON.stringify(maps.data))
        assert.deepStrictEqual(maps.data.map(map => map.name), ["shared-map"])
        assert.strictEqual((await http.get(`${api}/map?id=${sharedId}`)).status, 200)
        assert.strictEqual((await http.get(`${api}/map?id=${aliceId}`)).status, 404)
        assert.strictEqual((await http.get(api + "/sources/db")).status, 200)
        assert.strictEqual((await http.get(api + "/dataModels")).status, 200)
    })

    it("a guest saves, modifies, deletes nothing: 401 with WWW-Authenticate", async function () {
        const attempts = [
            http.post(api + "/map/register", record("guest-map")),
            http.put(api + "/map", record("shared-map")),
            http.delete(`${api}/map?id=${sharedId}`),
            http.post(api + "/source", { name: "guest-source", source: [{}] }),
            http.put(api + "/source", { name: "x", source: [{}] }),
            http.delete(api + "/source?id=" + "0".repeat(24)),
            http.post(api + "/dataModel", { name: "guest-schema", dataModel: schema }),
            http.put(api + "/map/source", { mapRef: sharedId, sourceDataID: "0".repeat(24) }),
            http.get(api + "/logs"),
            http.get(api + "/sessions")
        ]
        for (const res of await Promise.all(attempts)) {
            assert.strictEqual(res.status, 401, `${res.config.method} ${res.config.url}: ${res.status}`)
            assert.match(res.headers["www-authenticate"], /^Bearer/)
        }
        assert.deepStrictEqual((await http.get(api + "/maps")).data.map(map => map.name), ["shared-map"], "nothing changed")
    })

    it("a guest transforms, without writers (the result in the answer only)", async function () {
        const res = await http.post(api + "/map/transform", {
            sourceDataType: "json", sourceData: [{ name: "a" }], mapData: { name: "name", targetDataModel: "DataModelTemp" }, dataModel: schema,
            config: { NGSI_entity: false, mappingReport: true, writers: ["orionWriter", "fileWriter"] }
        })
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        assert.strictEqual(res.data[0].name, "a")
        assert.strictEqual(res.data[res.data.length - 1].ORION_REPORT, "Orion writer not enabled")
        const preview = await http.post(api + "/cleanSchema", schema)
        assert.strictEqual(preview.status, 200)
    })

    it("a token not valid is a 401, not a guest", async function () {
        const res = await http.get(api + "/maps", { headers: { Authorization: "Bearer not-a-token" } })
        assert.strictEqual(res.status, 401)
        const other = jwt.sign({ azp: "dmm-test", email: "eve@example.org" }, crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey, { algorithm: "RS256" })
        assert.strictEqual((await http.get(api + "/maps", { headers: { Authorization: "Bearer " + other } })).status, 401)
    })
})

describe("without allowAnonymous (as before): no token, 401", function () {
    let dmm

    before(async function () {
        dmm = await startDmm(await connectTestDb(), {
            authConfig: { disableAuth: false, allowAnonymous: false, clientId: "dmm-test", publicKey: PEM, publicKeys: [PEM], introspect: false }
        })
    })
    after(async function () {
        if (dmm) await dmm.stop()
    })

    it("GET /maps without a token: 401; with a token: 200", async function () {
        assert.strictEqual((await http.get(dmm.api + "/maps")).status, 401)
        assert.strictEqual((await http.get(dmm.api + "/maps", as("alice@example.org"))).status, 200)
    })
})
