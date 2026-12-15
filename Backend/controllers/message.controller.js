import Chat from "../models/Chat.js";
import Message from "../models/Message.js";

export const addMessage = async (req, res) => {
  const { chatId } = req.params;
  const { userId } = req;
  const text = req.body?.text;
  const failure = { message: "Failed to add message!" };

  try {
    const chat = await Chat.findById(chatId).select("user1Id user2Id");
    if (!chat) return res.status(404).json({ message: "Chat not found!" });
    if (!chat.user1Id.equals(userId) && !chat.user2Id.equals(userId)) {
      return res.status(403).json({ message: "You do not have permission to view this chat" });
    }
    if (typeof text !== "string" || !text.trim()) {
      return res.status(400).json({ message: "Message text required" });
    }

    const message = await Chat.db.transaction(async session => {
      const sent = await new Message({ text, chatId, userId }).save({ session });
      const result = await Chat.updateOne(
        { _id: chatId, $or: [{ user1Id: userId }, { user2Id: userId }] },
        { $set: { seenBy: [userId], lastMessage: text } },
        { session }
      );
      if (!result.matchedCount) throw new Error("Chat membership changed");
      return sent;
    });
    return res.status(200).json(message);
  } catch (error) {
    if (error.name === "CastError") return res.status(400).json({ message: "Invalid chat ID" });
    return res.status(500).json(failure);
  }
};
