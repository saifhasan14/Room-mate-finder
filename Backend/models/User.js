import mongoose, { Schema } from "mongoose";
import { createdAt, schemaOptions } from "./schemaOptions.js";

const userSchema = new Schema({
  email: { type: String, required: true, unique: true },
  username: { type: String, required: true, unique: true },
  password: { type: String, required: true, select: false },
  avatar: String,
  createdAt
}, { ...schemaOptions, collection: "User" });

userSchema.virtual("posts", {
  ref: "Post", localField: "_id", foreignField: "userId"
});
userSchema.virtual("savedPosts", {
  ref: "SavedPost", localField: "_id", foreignField: "userId"
});

export default mongoose.model("User", userSchema);
