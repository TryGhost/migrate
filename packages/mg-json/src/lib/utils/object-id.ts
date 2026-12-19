import bsonObjectID from 'bson-objectid';

/*
 * bson-objectid's typings declare an ES default export, but the package is CommonJS
 * (`module.exports = ObjectID`). Under NodeNext the default import is the constructor at
 * runtime but is typed as the module object, so re-type it as the constructor here.
 */
const ObjectID = bsonObjectID as unknown as typeof bsonObjectID.default;
type ObjectID = bsonObjectID.default;

export default ObjectID;
