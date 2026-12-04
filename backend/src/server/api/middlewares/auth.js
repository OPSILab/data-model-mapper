const config = require('../../../../config')
const axios = require('axios');
const jwt = require('jsonwebtoken');
//const authConfig = (await axios.get("http://localhost:12345/data-model-mapper-gui/assets/config.json")).data
const authConfig = config.authConfig
const keycloakServerURL = authConfig.idmHost;
const realm = authConfig.authRealm;
const clientID = authConfig.clientId;
const clientSecret = authConfig.secret;
const log = require("../../../utils/logger")
const { Logger } = log
const logger = require('percocologger')
const common = require("../../../utils/common")
const minioWriter = common.isMinioWriterActive() ? require("../../../writers/minioWriter") : null
const mergeConfig = require("../../../utils/configHandler").mergeConfig
const mongoose = require("mongoose")

// The fields this middleware adds to the body of every request (configuration, user, bucket). For the requests whose
// body IS the payload (a schema to clean or dereference, the properties of a geojson) they must not end up in the
// response: requestPayload(req) gives the body as the client sent it.
const AUTH_FIELDS = ["config", "pilot", "email", "bucketName", "prefix"]

function rememberClientFields(req) {
    const original = {}
    for (const field of AUTH_FIELDS)
        if (req.body && Object.prototype.hasOwnProperty.call(req.body, field))
            original[field] = JSON.parse(JSON.stringify(req.body[field] ?? null))
    // not enumerable: never serialized with the request
    Object.defineProperty(req, "dmmClientFields", { value: original, configurable: true })
}

/** The body as the client sent it: without the fields added by auth (or with their original values). */
function requestPayload(req) {
    const original = req.dmmClientFields || {}
    // an array body (the properties of a geojson): its items only
    if (Array.isArray(req.body)) return req.body.slice()
    const payload = { ...req.body }
    for (const field of AUTH_FIELDS)
        if (Object.prototype.hasOwnProperty.call(original, field))
            payload[field] = original[field]
        else
            delete payload[field]
    return payload
}

// What a guest can do (authConfig.allowAnonymous, no token): read (GET) and compute without saving: transform and parse
// (without writers), the previews and the schema tools. Everything else (save, modify, delete): 401, the login asked.
// (not the logs and the list of the sessions: they name the users)
const ANONYMOUS_POST = new Set(["/map/transform", "/parse", "/excel/preview", "/dereferenceSchema", "/cleanSchema", "/buildGeoJson"])
const ANONYMOUS_GET_DENIED = new Set(["/logs", "/sessions"])
function anonymousAllowed(req) {
    const path = req.route?.path || req.path
    if (req.method == "GET" || req.method == "HEAD" || req.method == "OPTIONS")
        return !ANONYMOUS_GET_DENIED.has(path)
    return req.method == "POST" && ANONYMOUS_POST.has(path)
}

function parseJwt(token) {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString());
}

function send(res, status, body) {
    try {
        if (!body)
            res.sendStatus(status)
        else if (status)
            res.status(status).send(body)
        else
            res.send(body)
    }
    catch (error) {
        logger.error(error)
    }
    process.dataModelMapper.resetConfig = undefined
}

// RFC 6750 / RFC 9110: no token, or a token that is not valid (malformed, wrong signature, expired, not active, not
// issued for this client): 401 with WWW-Authenticate - the client gets a new token and retries. 403 only for a valid
// token without the permission (bucket, role): a new token would not change that.
const JWT_ERRORS = new Set(["JsonWebTokenError", "TokenExpiredError", "NotBeforeError"])
function unauthorized(res, description) {
    try {
        res.set("WWW-Authenticate", description ? `Bearer error="invalid_token", error_description="${String(description).replace(/["\\]/g, "'")}"` : "Bearer")
    }
    catch (error) {
        logger.error(error)
    }
    return send(res, 401, description ? "Invalid token: " + description : "Authentication required")
}

module.exports = {
    requestPayload,
    auth: async (req, res, next) => {

        process.env.start = Date.now()

        if (req.body.file)
            req.body = JSON.parse(req.body.file)
        else
            if (req.file)
                if (req.body)
                    req.body.file = req.file.buffer.toString('utf8');
                else
                    req.body = { file: req.file.buffer.toString('utf8') }

        rememberClientFields(req)

        if (req.body.mapID || req.body.mapDescription || req.body.adapterID) {
            const Map = process.shared.Map
            let map
            if (req.body.mapDescription)
                map = await Map.findOne({ description: req.body.mapDescription })
            else if (config.idVersion == 1 || req.body.config?.idVersion == 1)
                map = await Map.findOne({ id: req.body.mapID || req.body.adapterID })
                    || await Map.findOne({ name: req.body.mapID || req.body.adapterID })
            else if (mongoose.Types.ObjectId.isValid(req.body.mapID || req.body.adapterID))
                map = await Map.findOne({ _id: req.body.mapID || req.body.adapterID })
            else
                map = await Map.findOne({ id: req.body.mapID || req.body.adapterID })
                    || await Map.findOne({ name: req.body.mapID || req.body.adapterID })
            // The map carries a stored config, but assigning it here DISCARDED whatever the
            // caller sent in the body: a request asking for mappingMode "light" silently ran in
            // the map's mode. Merge instead, with the request winning, so precedence reads
            // global config < map config < request config.
            // JSON round-trip first: config is a Mixed field, so map.config can arrive as a
            // Mongoose-backed object whose internal keys would leak into the spread.
            if (map?.config)
                if (Array.isArray(req.body.config))
                    req.body.config = JSON.parse(JSON.stringify(map.config))
                else
                    req.body.config = mergeConfig(JSON.parse(JSON.stringify(map.config)), req.body.config || {})
        }
        if (Array.isArray(req.body.config))
            req.body.config = JSON.parse(JSON.stringify(config))
        else
            req.body.config = mergeConfig(JSON.parse(JSON.stringify(config)), req.body.config || {})

        // without a token, with authConfig.allowAnonymous: a guest, as with the login disabled (the user "shared": only the
        // records shared) but read only, and the transforms give the result without writing anything (Orion, MinIO, file)
        const anonymous = !authConfig.disableAuth && String(authConfig.allowAnonymous).toLowerCase() === "true" && !(req.headers.authorization || req.query.authorization)
        if (anonymous) {
            if (!anonymousAllowed(req))
                return unauthorized(res)
            Object.defineProperty(req, "dmmAnonymous", { value: true, configurable: true })
            if (req.body.config && typeof req.body.config == "object")
                req.body.config.writers = []
        }

        if (authConfig.disableAuth || anonymous) {
            let pilot = "shared", username = "shared", email = "shared"
            if (!req.body.config)
                req.body.config = {
                    orionWriter: {}
                }
            req.body.config.orionWriter.fiwareService = req.body.bucketName = "shared"//+ "/" + email + "/" + config.minioWriter.defaultInputFolderName//{pilot, email}
            req.body.prefix = (email || username) + "/" + "default"
            req.body.config.group = email || username
            req.body.config.orionWriter.fiwareServicePath = "/" + pilot.toLowerCase()
            req.body.pilot = pilot
            req.body.email = email
            next()
        }

        else {
            let authHeader = req.headers.authorization || req.query.authorization;

            if (authHeader) {
                if (authHeader && !authHeader.startsWith("Bearer"))
                    authHeader = "Bearer " + authHeader

                logger.debug("Authorization header:", authHeader)
                const jwtToken = authHeader.split(' ')[1];

                //logger.debug("!" + jwtToken, "\n", Buffer.from(jwtToken.split(".")[1], 'base64').toString())

                let verifiedToken
                if (authConfig.publicKeys) {
                    let authenticated = false
                    let error
                    for (let publicKey of authConfig.publicKeys)
                        try {
                            verifiedToken = jwt.verify(jwtToken, //Buffer.from(
                                publicKey
                                //, 'base64').toString()
                                //-------//
                                , { algorithms: ['RS256'] })
                            authenticated = true
                            break
                        }
                        catch (err) {
                            if (err.name == "TokenExpiredError" || err.message == "invalid token" || err.message == "jwt malformed")
                                return unauthorized(res, err.message);
                            else {
                                logger.warn("Still trying to validate token... ", err.message)
                                error = err
                            }
                        }
                    if (!authenticated) {
                        logger.error(error)
                        if (JWT_ERRORS.has(error?.name))
                            return unauthorized(res, error.message);
                        else
                            return send(res, 500);
                    }
                }
                else
                    try {
                        verifiedToken = jwt.verify(jwtToken, //Buffer.from(
                            authConfig.publicKey
                            //, 'base64').toString()
                            //-------//
                            , { algorithms: ['RS256'] })
                    }
                    catch (error) {

                        logger.error(error)
                        if (JWT_ERRORS.has(error?.name))
                            return unauthorized(res, error.message);
                        else
                            return send(res, 500);
                    }


                if (authConfig.introspect) {
                    const introspectionEndpoint = `${keycloakServerURL}/realms/${realm}/protocol/openid-connect/token/introspect`;

                    const data = new URLSearchParams();
                    data.append('token', jwtToken);
                    data.append('client_id', clientID);
                    data.append('client_secret', clientSecret);

                    axios.post(introspectionEndpoint, data)
                        .then(response => {
                            if (response.data.active) {
                                logger.info('Token valid:', response.data);
                                next();
                            } else {
                                logger.error('Token not valid.');
                                return unauthorized(res, 'token not active')
                            }
                        })
                        .catch(error => {
                            logger.error(error.response.data)
                            logger.error('Errore during token verify:', error.message);
                            send(res, 500)
                        });
                }
                else {

                    const decodedToken = verifiedToken || parseJwt(jwtToken)

                    logger.debug("Token valid ", (decodedToken.azp == authConfig.clientId) && ((decodedToken.exp * 1000) > Date.now()))
                    if ((decodedToken.azp == authConfig.clientId) && ((decodedToken.exp * 1000) > Date.now())) {


                        if (common.isMinioWriterActive()) {
                            try {
                                var data = (await axios.get(config.authConfig.userInfoEndpoint, { headers: { "Authorization": authHeader } })).data
                            }
                            catch (error) {
                                logger.error(error?.toString())
                                logger.error(error?.response?.data || error?.response)
                                //req.body.prefix = decodedToken.email
                                //config.group = decodedToken.email
                                try {
                                    data = await minioWriter.getUserData(decodedToken.email)
                                }
                                catch (error) {
                                    logger.error(error)
                                    if (config.minioWriter.restrictAccess)
                                        return send(res, 500, error || error.toString())
                                }
                            }

                            let pilot = data?.pilot || decodedToken.pilot || "shared"
                            let email = data?.email || decodedToken.email || "shared"
                            let username = data?.username || decodedToken.username || "shared"

                            if (!req.body.config)
                                req.body.config = {
                                    orionWriter: {}
                                }
                            req.body.config.orionWriter.fiwareService = req.body.bucketName = pilot.toLowerCase() //+ "/" + email + "/" + config.minioWriter.defaultInputFolderName//{pilot, email}
                            req.body.prefix = (email || username) + "/" + config.minioWriter.defaultInputFolderName
                            req.body.config.group = email || username
                            req.body.config.orionWriter.fiwareServicePath = "/" + pilot.toLowerCase()
                            req.body.pilot = pilot
                            req.body.email = email
                        }
                        else {
                            let pilot = "shared", username = "shared", email = "shared"
                            if (!req.body.config)
                                req.body.config = {
                                    orionWriter: {}
                                }
                            req.body.config.orionWriter.fiwareService = req.body.bucketName = decodedToken.pilot?.toLowerCase() || "shared" //+ "/" + email + "/" + config.minioWriter.defaultInputFolderName//{pilot, email}
                            req.body.prefix = (decodedToken.email || decodedToken.username || username) + "/" + config.minioWriter.defaultInputFolderName
                            req.body.config.group = decodedToken.email || decodedToken.username || username
                            req.body.config.orionWriter.fiwareServicePath = "/" + decodedToken.pilot?.toLowerCase() || pilot
                            req.body.pilot = decodedToken.pilot || pilot
                            req.body.email = decodedToken.email || decodedToken.username || email
                        }
                        //logger.debug(req.body.prefix)



                        //logger.debug(req.body, req.params, req.query)

                        //if (req.params.bucketName && req.params.objectName)
                        //    logger.debug(req.body.bucketName , req.params.bucketName , req.body.prefix , req.params.objectName.split("/")[0] + "/" + req.params.objectName.split("/")[1])

                        if ((!req.params.bucketName || !req.params.objectName) || (req.body.bucketName == req.params.bucketName))// && req.body.prefix == req.params.objectName.split("/")[0] + "/" + req.params.objectName.split("/")[1]))
                            next()
                        else {
                            logger.debug("Available bucketname is " + req.body.bucketName + " and you tried to access " + req.params.bucketName)// + ".\nAvailable prefix is " + req.body.prefix + " and you tried to access this object " + req.params.objectName)
                            send(res, 403, "Available bucketname is " + req.body.bucketName + " and you tried to access " + req.params.bucketName)// + ".\nAvailable prefix is " + req.body.prefix + " and you tried to access this object " + req.params.objectName)
                        }
                    }
                    else {
                        logger.debug(decodedToken.azp)
                        logger.debug(authConfig.clientId)
                        logger.debug((decodedToken.exp * 1000) - Date.now())
                        return unauthorized(res, 'token not issued for this client or expired')
                    }
                }
            }
            else
                return unauthorized(res)
        }
    }
};