import mongoose, { Schema } from "mongoose";
import { createdAt, schemaOptions } from "./schemaOptions.js";

const savedPostSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  postId: { type: Schema.Types.ObjectId, ref: "Post", required: true },
  createdAt
}, { ...schemaOptions, collection: "SavedPost" });

savedPostSchema.index({ userId: 1, postId: 1 }, { unique: true });
savedPostSchema.virtual("user", {
  ref: "User", localField: "userId", foreignField: "_id", justOne: true
});
savedPostSchema.virtual("post", {
  ref: "Post", localField: "postId", foreignField: "_id", justOne: true
});

export default mongoose.model("SavedPost", savedPostSchema);
