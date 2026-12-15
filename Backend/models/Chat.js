import mongoose, { Schema } from "mongoose";
import { createdAt, schemaOptions } from "./schemaOptions.js";

const chatSchema = new Schema({
  user1Id: { type: Schema.Types.ObjectId, ref: "User", required: true },
  user2Id: { type: Schema.Types.ObjectId, ref: "User", required: true },
  seenBy: {
    type: [{ type: Schema.Types.ObjectId, ref: "User", required: true }],
    required: true,
    castNonArrays: false
  },
  lastMessage: String,
  createdAt
}, { ...schemaOptions, collection: "Chat" });

chatSchema.index({ user1Id: 1, user2Id: 1 }, { unique: true });
chatSchema.virtual("messages", {
  ref: "Message", localField: "_id", foreignField: "chatId"
});

export default mongoose.model("Chat", chatSchema);
