import mongoose, { Schema } from "mongoose";
import { createdAt, schemaOptions } from "./schemaOptions.js";

const postSchema = new Schema({
  title: { type: String, required: true },
  price: { type: Schema.Types.Int32, required: true },
  images: {
    type: [{ type: String, required: true }],
    required: true,
    castNonArrays: false
  },
  address: { type: String, required: true },
  city: { type: String, required: true },
  bedroom: { type: Schema.Types.Int32, required: true },
  bathroom: { type: Schema.Types.Int32, required: true },
  latitude: { type: String, required: true },
  longitude: { type: String, required: true },
  type: { type: String, enum: ["share", "rent"], required: true },
  property: { type: String, enum: ["flat", "pg", "house", "condo"], required: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  createdAt
}, { ...schemaOptions, collection: "Post" });

postSchema.virtual("user", {
  ref: "User", localField: "userId", foreignField: "_id", justOne: true
});
postSchema.virtual("postDetail", {
  ref: "PostDetail", localField: "_id", foreignField: "postId", justOne: true
});
postSchema.virtual("savedPosts", {
  ref: "SavedPost", localField: "_id", foreignField: "postId"
});

export default mongoose.model("Post", postSchema);
