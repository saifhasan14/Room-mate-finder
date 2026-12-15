import mongoose, { Schema } from "mongoose";
import { createdAt, schemaOptions } from "./schemaOptions.js";

const messageSchema = new Schema({
  text: { type: String, required: true },
  // Prisma stores this sender ID as a BSON string, unlike chatId.
  userId: { type: String, required: true },
  chatId: { type: Schema.Types.ObjectId, ref: "Chat", required: true },
  createdAt
}, { ...schemaOptions, collection: "Message" });

// The existing API requires a string but accepts an empty one.
messageSchema.path("text").checkRequired = value => typeof value === "string";

messageSchema.virtual("chat", {
  ref: "Chat", localField: "chatId", foreignField: "_id", justOne: true
});

export default mongoose.model("Message", messageSchema);
