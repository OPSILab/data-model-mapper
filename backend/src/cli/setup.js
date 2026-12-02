/*******************************************************************************
 * Data Model Mapper
 *  Copyright (C) 2019 Engineering Ingegneria Informatica S.p.A.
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

const commandLine = require('../utils/confUtils');
const dmmProcess = require('../utils/process');
const config = require('../../config')

const log = require('../utils/logger')//.app(module);
const { Logger } = log
const logger = require('percocologger')
const utils = require('../utils/utils');

module.exports = async (sourceDataIn, mapPathIn, dataModelIn, schema, NGSI_entity, minioObj, config, res, decodeOptions, rawSourceData, sourceDataType) => {
    logger.info("Initializing Mapper in " + (config.mode == "commandLine" ? "Command Line " : "Server ") + "Mode");
    logger.debug({sourceDataIn, mapPathIn, dataModelIn, schema, NGSI_entity, minioObj, config, decodeOptions, rawSourceData})

    if (Array.isArray(sourceDataIn)) sourceDataIn = sourceDataIn[0]

    if (commandLine.init(sourceDataIn, mapPathIn, dataModelIn, config, rawSourceData)) {

        logger.debug("commandLine.init()");

        // file path or directly string/binary content 
        var sourceData = rawSourceData? null : sourceDataIn || commandLine.getParam('sourceDataPath');
        var mapPath = mapPathIn || commandLine.getParam('mapPath');
        var dataModelPath = utils.getDataModelPath(dataModelIn) || commandLine.getParam('targetDataModel');

        try {
            await dmmProcess.processSource(sourceData, sourceDataType, mapPath, dataModelPath, schema, NGSI_entity, minioObj, config, res, rawSourceData, decodeOptions)
        } catch (error) {
            logger.error(error)
            // Rethrown to the service, which closes the session with it (500 / status error in GET /reportSync).
            // It used to be `dmmProcess.dataModelMapper.setupError = error; return error`, but utils/process.js has no
            // dataModelMapper: that line threw a TypeError, which is what the service actually caught and reported
            // ("Cannot set properties of undefined") instead of the real error.
            throw error
        }

        logger.debug("process.processSource end")

    } else {
        //logger.error(sourceDataIn, mapPathIn, dataModelIn, schema, NGSI_entity, minioObj, config, res?.body, res?.dmm)
        logger.error("There was an error while initializing Mapper configuration")
        if (!process.dataModelMapper)
            process.dataModelMapper = {}
        process.dataModelMapper.setupError = "There was an error while initializing Mapper configuration"
    }
};

