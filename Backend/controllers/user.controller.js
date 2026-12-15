import bcrypt from "bcrypt";
import { isObjectIdOrHexString } from "mongoose";
import User from "../models/User.js";
import Post from "../models/Post.js";
import SavedPost from "../models/SavedPost.js";
import Chat from "../models/Chat.js";
import { userInfo } from "../lib/userInfo.js";

export const getUsers = async (req, res) => {
  try {
    const users = await User.find();
    return res.status(200).json(users.map(userInfo));
  } catch {
    return res.status(500).json({ message: "Failed to get users!" });
  }
};

export const getUser = async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    return res.status(200).json(user ? userInfo(user) : null);
  } catch {
    return res.status(500).json({ message: "Failed to get user!" });
  }
};

export const updateUser = async (req, res) => {
  const { id } = req.params;
  if (id !== req.userId) {
    return res.status(403).json({ message: "Not Authorized!" });
  }

  const { username, email, password, avatar } = req.body ?? {};
  const failure = { message: "Failed to update users!" };
  if ((username !== undefined && (typeof username !== "string" || !username.trim())) ||
      (email !== undefined && (typeof email !== "string" || !/^[^\s@]+@[^\s@]+$/.test(email))) ||
      (password !== undefined && typeof password !== "string") ||
      (avatar != null && typeof avatar !== "string")) {
    return res.status(400).json({ message: "Invalid profile fields" });
  }
  try {
    const changes = {};
    if (username !== undefined) changes.username = username;
    if (email !== undefined) changes.email = email;
    if (avatar) changes.avatar = avatar;
    if (password) changes.password = await bcrypt.hash(password, 10);

    const user = await User.findByIdAndUpdate(id, { $set: changes }, {
      returnDocument: "after",
      runValidators: true
    });
    if (!user) return res.status(404).json({ message: "User not found" });
    return res.status(200).json(userInfo(user));
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: "Username or Email already exist" });
    return res.status(500).json(failure);
  }
};

export const deleteUser = async (req, res) => {
  const { id } = req.params;
  if (id !== req.userId) {
    return res.status(403).json({ message: "Not Authorized!" });
  }

  const failure = { message: "Failed to delete users!" };
  try {
    // Preserve Prisma's required relations. Mongoose refs alone do not restrict deletes.
    if (await Post.exists({ userId: id }) || await SavedPost.exists({ userId: id })) {
      return res.status(409).json({ message: "Remove your listings and bookmarks first" });
    }
    const result = await User.deleteOne({ _id: id });
    if (!result.deletedCount) return res.status(404).json({ message: "User not found" });
    res.clearCookie("token");
    return res.status(200).json({ message: "User deleted" });
  } catch {
    return res.status(500).json(failure);
  }
};

export const savePost = async (req, res) => {
  const userId = req.userId;
  const postId = req.body?.postId;
  const failure = { message: "Failed to save post!" };
  if (!isObjectIdOrHexString(postId)) return res.status(400).json({ message: "Invalid post ID" });

  try {
    const saved = await SavedPost.exists({ userId, postId });
    if (saved) {
      const result = await SavedPost.deleteOne({ _id: saved._id });
      if (!result.deletedCount) return res.status(500).json(failure);
      return res.status(200).json({ message: "Post removed from saved list" });
    }
    if (!await Post.exists({ _id: postId })) return res.status(404).json({ message: "Post not found" });
    await SavedPost.create({ userId, postId });
    return res.status(200).json({ message: "Post saved" });
  } catch {
    return res.status(500).json(failure);
  }
};

export const profilePosts = async (req, res) => {
  const userId = req.userId;
  const failure = { message: "Failed to get profile posts!" };
  try {
    const userPosts = await Post.find({ userId });
    const saved = await SavedPost.find({ userId }).populate("post");
    const savedPosts = saved.map(item => item.post).filter(Boolean);
    return res.status(200).json({ userPosts, savedPosts });
  } catch {
    return res.status(500).json(failure);
  }
};

export const getNotificationNumber = async (req, res) => {
  const userId = req.userId;
  try {
    const number = await Chat.countDocuments({
      $or: [{ user1Id: userId }, { user2Id: userId }],
      seenBy: { $ne: userId }
    });
    return res.status(200).json(number);
  } catch {
    return res.status(500).json({ message: "Failed to get profile posts!" });
  }
};
