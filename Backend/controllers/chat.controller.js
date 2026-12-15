import { isObjectIdOrHexString } from "mongoose";
import Chat from "../models/Chat.js";
import Message from "../models/Message.js";
import User from "../models/User.js";

const chatFields = "user1Id user2Id createdAt seenBy lastMessage";

function participant(userId) {
  return { $or: [{ user1Id: userId }, { user2Id: userId }] };
}

function chatInfo(chat) {
  return { ...chat.toJSON(), lastMessage: chat.lastMessage ?? null };
}

export const getChats = async (req, res) => {
  try {
    const chats = await Chat.find(participant(req.userId)).select(chatFields);
    if (!chats.length) return res.status(200).json([]);

    // Fetch all receivers in one query, keeping both stored participant IDs intact.
    const receiverIds = chats.map(chat =>
      chat.user1Id.equals(req.userId) ? chat.user2Id : chat.user1Id
    );
    const users = await User.find({ _id: { $in: receiverIds } }).select("username avatar");
    const receivers = new Map(users.map(user => [
      user.id, { id: user.id, username: user.username, avatar: user.avatar ?? null }
    ]));
    return res.status(200).json(chats.map((chat, index) => ({
      ...chatInfo(chat),
      receiver: receivers.get(String(receiverIds[index])) ?? {
        id: String(receiverIds[index]), username: "Deleted user", avatar: null
      }
    })));
  } catch {
    return res.status(500).json({ message: "Failed to get chats!" });
  }
};

export const getChat = async (req, res) => {
  const { id } = req.params;
  if (!isObjectIdOrHexString(id)) return res.status(400).json({ message: "Invalid chat ID" });
  try {
    const chat = await Chat.findOneAndUpdate(
      { _id: id, ...participant(req.userId) },
      { $addToSet: { seenBy: req.userId } },
      { returnDocument: "after" }
    ).select(chatFields).populate({
      path: "messages", model: Message, select: "text userId chatId createdAt",
      options: { sort: { createdAt: 1 } }
    });
    if (!chat) {
      if (await Chat.exists({ _id: id })) return res.status(403).json({ message: "Unauthorized" });
      return res.status(404).json({ message: "Chat not found" });
    }
    return res.status(200).json(chatInfo(chat));
  } catch {
    return res.status(500).json({ message: "Failed to get chat!" });
  }
};

export const addChat = async (req, res) => {
  const receiverId = req.body?.receiverId;
  const failure = { message: "Failed to add chat!" };
  if (!isObjectIdOrHexString(receiverId)) return res.status(400).json({ message: "Invalid receiver" });

  const [user1Id, user2Id] = [req.userId, receiverId].sort();
  const pair = { user1Id, user2Id };
  try {
    if (!await User.exists({ _id: receiverId })) return res.status(404).json({ message: "Receiver not found" });
    let chat;
    try {
      chat = await Chat.findOneAndUpdate(
        pair,
        { $setOnInsert: { seenBy: [req.userId] } },
        { upsert: true, returnDocument: "after", runValidators: true }
      ).select(chatFields);
    } catch (error) {
      // A concurrent upsert may have inserted the unique pair first.
      if (error.code !== 11000) throw error;
      chat = await Chat.findOne(pair).select(chatFields);
    }
    return res.status(200).json(chatInfo(chat));
  } catch {
    return res.status(500).json(failure);
  }
};

export const readChat = async (req, res) => {
  const { id } = req.params;
  if (!isObjectIdOrHexString(id)) return res.status(400).json({ message: "Invalid chat ID" });
  const failure = { message: "Failed to read chat!" };
  try {
    const chat = await Chat.findOneAndUpdate(
      { _id: id, ...participant(req.userId) },
      { $addToSet: { seenBy: [req.userId] } },
      { returnDocument: "after" }
    ).select(chatFields);
    if (!chat) {
      if (await Chat.exists({ _id: id })) return res.status(403).json({ message: "Unauthorized" });
      return res.status(404).json({ message: "Chat not found" });
    }
    return res.status(200).json(chatInfo(chat));
  } catch {
    return res.status(500).json(failure);
  }
};
