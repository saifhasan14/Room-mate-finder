import mongoose, { Schema } from "mongoose";
import { schemaOptions } from "./schemaOptions.js";

const postDetailSchema = new Schema({
  desc: { type: String, required: true },
  utilities: String,
  pet: String,
  income: String,
  size: Schema.Types.Int32,
  hospital: Schema.Types.Int32,
  bus: Schema.Types.Int32,
  restaurant: Schema.Types.Int32,
  postId: { type: Schema.Types.ObjectId, ref: "Post", required: true, unique: true }
}, { ...schemaOptions, collection: "PostDetail" });

postDetailSchema.virtual("post", {
  ref: "Post", localField: "postId", foreignField: "_id", justOne: true
});

export default mongoose.model("PostDetail", postDetailSchema);
