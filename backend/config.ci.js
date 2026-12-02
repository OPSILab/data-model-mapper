/* Configuration for the automated tests in CI (.github/workflows/tests-backend.yml): config.js is not in git, so the
 * workflow copies this file to config.js. It is config.template.js with what a machine without Orion, MinIO and
 * Keycloak needs: no writers, real local folders, no authentication, the test MongoDB of DMM_TEST_MONGO.
 * The integration tests override the rest per mapper they start (tests/integration/helpers/harness.js).
 */
const config = require("./config.template.js")

Object.assign(config, {
    mode: "server",
    writers: [],
    disableAjv: true,
    sourceDataPath: "input/",
    mongo: process.env.DMM_TEST_MONGO || "mongodb://localhost:27017/DataModelMapper_ci_test",
    sessionLocation: { mongo: false, filesystem: true }
})
config.authConfig.disableAuth = true
config.debug = { ...config.debug, sdmxCache: false, cacheDownloadedData: false }

module.exports = config
