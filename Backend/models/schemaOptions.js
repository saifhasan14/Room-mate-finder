// Prisma exposes MongoDB's _id as id and does not store a version key.
const serialization = {
  virtuals: true,
  flattenObjectIds: true,
  transform(_doc, result) {
    delete result._id;
    delete result.password;
    return result;
  }
};

export const schemaOptions = {
  versionKey: false,
  autoCreate: false,
  autoIndex: false,
  autoSearchIndex: false,
  toJSON: serialization,
  toObject: serialization
};

export const createdAt = { type: Date, required: true, default: Date.now };
