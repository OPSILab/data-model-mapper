/*******************************************************************************
 * Data Model Mapper
 *  Copyright (C) 2018 Engineering Ingegneria Informatica S.p.A.
 *  
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * at your option) any later version.
 *  
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.
 *  
 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 ******************************************************************************/
const path = require('path');

var config = {

    /********************** GLOBAL APPLICATION CONFIGURATION *****************
    * Followings are related to global configurations of the application
    **/
    env: 'debug', // debug or production
    mode: 'commandLine', // commandLine or server 
    logLevel: 'debug', // error, warn, info, verbose, debug or trace
    httpPort: 8081, // PORT where the application will listen if ran in server mode
    host: "",
    externalPort: undefined, //use undefined if, in prod, you are exposing the data model mapper server with domain instead of IP:port
    modelSchemaFolder: path.join(__dirname, "dataModels"), // DO NOT TOUCH - Data Model schemas folder
    NGSI_entity: false, // enable or disable ngsi entity source 
    ignoreValidation: false, // ignore validation errors
    disableAjv: false, // disable an external validator,
    mappingReport: false, // disable output mapping report
    logSaveInterval: 30000, // log backup interval
    idVersion: 2, // 1 for 2023 version compatibility mode (id), 2 for newest version (_id). This affects MongoDB queries
    noSchema: false, // experimental mode with no schema provided
    onlyEPSG4326: false, // allows only geojson with EPSG4326 coordinates
    maxFileSize: 25, // max file size upload in MB
    unionDelimiter: "",
    filterMatch: false,
    allowParenthesis: true,
    mapTilerKey: "8JYNjx8UQfefRRQUEjwZ",
    truncateLogs: false,
    writeJsonStatOnFile: true,
    jsonStatDims: "array",
    stopsTestsOnErrors: false, // stops the process on errors
    mongoMaxStorageMB: 500, // max MongoDB storage in MB, after which the cleanup process is triggered
    fileMaxStorageMB: 500, // max filesystem storage in MB, after which the cleanup process is triggered
    batch: 30000, // number of records to be saved in batch in MongoDB
    forceInitAfterMapping: true, // if true, after each mapping, the app will be reinitialized, to free memory and reset configuration
    sessionLocation: {
        mongo: false, // if true, session output will be saved in MongoDB collection
        filesystem: false // if true, session output will be saved in filesystem
    },
    // If false, the session file holds a "Sessions disabled" placeholder instead of the session.
    // GET /api/report and GET /api/session both read that file, so they need this to be true.
    // It serialises the whole res.dmm, which on large mappings is memory-heavy.
    enableSessions: true,
    report: {
        errorsDetails: true
    },
    manualCheckMaximumSpaceOverflow: false, // if true, the check of maximum space overflow will be triggered only by a specific endpoint, otherwise it will be automatically checked at the end of each mapping process
    
    dontWriteTempFiles:true,
    newSdmxDecode : true,
    mappingMode: "full", // light or full, if light, the mapping will be using maps.js in assets

    /********************** 3 INPUTS CONFIGURATION ************************
    * Followings are related to Mapping MANDATORY inputs (source, map, data model).
    * File Paths can be either absolute or relative
    **/

    sourceDataPath: "C:\\path\\to\\inputFile.csv (Windows) or /path/to/inputFile.csv (Mac/Linux)",
    mapPath: "C:\\path\\to\\map.json (Windows) or /path/to/map.json (Mac/Linux)",
    targetDataModel: "Data Model name, according to the related Schema contained in the DataModels folder",
    logPath: "logs/",

    /************************** Rows/Objects proccesing range *************
    * Following indicates the start and end row/object of the input file to be proccessed
    * To indicate "until end", use Number.MAX_VALUE in rowEnd
    **/
    rowStart: 0,
    rowEnd: Number.MAX_VALUE,

    /************************** Output string clean ***********************
    * The regex to delete from the output string fields
    * **/

    regexClean: {
        custom: /\0/g, // the regex provided from the request in server mode
        default: /\n|'|<|>|"|'|=|;|\(|\)/g // DO NOT TOUCH this is the default value for ngsi entity
    },

    // Which output strings the regexClean profile above is applied to:
    //   "all" -> entity ids AND every data value / field name (legacy behaviour)
    //   anything else (default) -> entity ids only, via cleanIdString
    regexCleanDest: "id",

    /************************* CSV Parser configuration *******************
     * Configuration parameters in case of CSV input
     **/
    delimiter: ",", // Column delimiter
    endLine: "\n",  // Row delimiter
    deleteEmptySpaceAtBeginning: true, // If set as true, the empty space at the beginning of the string will be deleted

    /********************** OUTPUT/WRITERS CONFIGURATION ****************** 
    * Following is related to writers which will handle mapped objects. Possible values: fileWriter, orionWriter, minioWriter
    **/
    writers: ["orionWriter", "fileWriter", "minioWriter"],

    /********************* OUTPUT ID PATTERN CONFIGURATION ****************
    * Following used for id pattern creation
    **/

    site: "SomeRZ",
    service: "SomeService",
    group: "CSV", // could be any value, CSV used to group all entities, for these site and service, coming from a CSV.

    /*********** DO NOT TOUCH ********************************************/
    // Following represents the reserved field name in the MAP file, whose value (string or string array ),
    // will represent one or more fields from which the entityName part of the resulting ID will be taken
    // It is recommended to not modify it :), just use in the map the default field "entitySourceId" as reserved for this purpose

    entityNameField: "entitySourceId",
    idSeparator: "+", // the separator between the parts of the ID, in case more than one field is used for the entityNameField
    stringArraySeparator: "", // the separator of the values of a String Array in the map (e.g. "label": ["street", "number"]), other than the ID

    // (SOON) If the entityNameField is not specified in the map, the following indicates the prefix of generated ID 
    // it will be concatenated with the row / object number. If empty, that prefix will be the source filename

    entityDefaultPrefix: "ds", // SOON

    /************************* MongoDB configuration *******************
    * Configuration of MongoDB
    **/

    mongo: "mongodb://IPmongo:PORT/DataModelMapper", // mongo url

    /************************* Debugger enable *************************/

    debugger: false, // enable an alternate version of logger

    /*********************************************************************/
    
    decodeOptions: {
        sdmxTryEurostatFlow: true,
        // Eurostat may answer a data query asynchronously (a "queued" SOAP envelope): the mapper asks for the status every
        // pollIntervalMs and downloads the data once AVAILABLE, for at most timeoutMs, then the session ends with an error.
        // Keep timeoutMs below dmmNoProgressTimeoutMs of the Source-Connector (30 min), which waits meanwhile.
        eurostatAsync: { pollIntervalMs: 10000, timeoutMs: 1200000 }
    }

};

/*************** ORION Context Broker CONFIGURATION **********************/
config.orionWriter = {

    orionUrl: "https://orionUrl", // The Context Broker endpoint (baseUrl) where mapped entities will be stored (/v2/entities POST)
    mongoHost: "localhost",
    mongoPort: "27077",
    orionAuthHeaderName: "", // Authorization Header name (e.g. X-Auth-Token or Authorization) for Orion request // Leave blank if any
    orionAuthToken: "", // Authorization token name for Orion request (e.g. Bearer XXX) // Leave blank if any
    fiwareService: "", // Fiware-Service header to be put in the Orion request
    fiwareServicePath: "/", // Fiware-ServicePath header to be put in the Orion request
    enableProxy: false, // Enable Orion requests through a Proxy
    proxy: '', // insert in the form http://user:pwd@proxyHost:proxyPort
    skipExisting: false, // Skip mapped entities (same ID) already existing in the CB, otherwise update them according to updateMode parameter
    updateMode: "APPEND", // Possible values: APPEND, REPLACE. If to append or replace attributes in the existing entities. Used only if skipExisting = false
    maxRetry: 5, // Max retry number per entity POST, until the entity is skipped and marked as NOT WRITTEN
    parallelRequests: 30, // DO NOT TOUCH - Internal configuration for concurrent request parallelization
    keyValues: false, //If false, transforms Mapped object to an Orion Entity (explicit types in attributes)
    keyValuesOption: '?options=keyValues',
    relativeUrl: "/v2/entities",
    protocol: "v1",
    delayBetweenRequests: 1,
    delayBetweenPostAndPut: 1,
    retryDelay: 1000,
    avoidPut: true,
    promiseRequestRetryExternalLibrary: {
        retry: 0, // number or retries
        retryDelay: 5000, // delay between retries
        timeout: 10000 // timeout before socket hang up
    }
};

/*************** File Wirter CONFIGURATION *******************************/
config.fileWriter = {
    filePath: "./result.json",
    addBlankLine: true
};

/*************** Auth CONFIGURATION **************************************/
config.authConfig = {
    idmHost: "https://hostDomain/auth",
    userInfoEndpoint: "",
    clientId: "",
    username: "",
    password: "",
    disableAuth: false, // a boolean: any non-empty string, "false" included, counts as true
    allowAnonymous: false, // with the login enabled: requests without a token as a guest, the records shared only, read only, transforms without writers
    authProfile: "oidc",
    authRealm: "",
    introspect: false, // validate jwt with keycloak
    publicKey: "", // keycloak public key if you want to validate jwt without keycloak call
    secret: "" // don't push it
}

/*************** Minio writer CONFIGURATION *****************************/

config.minioWriter = {
    endPoint: '',
    port: 9000,
    useSSL: true,
    accessKey: '',
    secretKey: '',
    location: 'eu',
    defaultFileInput: '',
    defaultInputFolderName: '',
    defaultOutputFolderName: '',
    subscribe: {
        all: false,
        buckets: []
    }
}

config.debug = {
    writeParsedjsonStat: false,
    sdmxCache: true,
    writeParsedSdmx: false,
    writeParsedXml: false,
    cacheDownloadedData: false

}

module.exports = config;