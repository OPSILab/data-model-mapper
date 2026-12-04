const mongoose = require("mongoose");

const dataModel = mongoose.Schema({
  name: String,
  //id: String,
  mapRef : {},
  isAlsoReferencedBy : Array,
  sharedWithUsers: Boolean, // shared by its user with the other users (read only for them)
  user: String,
  dataModel: {}
}, { versionKey: false });

module.exports = mongoose.model("dataModel", dataModel);