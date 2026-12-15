import jwt from "jsonwebtoken";
import Post from "../models/Post.js";
import PostDetail from "../models/PostDetail.js";
import SavedPost from "../models/SavedPost.js";
import User from "../models/User.js";

const postFields = [
  "title", "price", "images", "address", "city", "bedroom", "bathroom",
  "latitude", "longitude", "type", "property"
];
const detailFields = ["desc", "utilities", "pet", "income", "size", "hospital", "bus", "restaurant"];

function pickFields(input, fields) {
  return Object.fromEntries(fields.filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]]));
}

export const getPosts = async (req, res) => {
  const query = req.query;
  const paginated = query.page !== undefined || query.limit !== undefined;
  const page = Number(query.page ?? 1);
  const limit = Number(query.limit ?? 20);
  const offset = (page - 1) * limit;
  const sort = query.sort || (paginated ? "-createdAt" : "");
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(offset) ||
      !Number.isInteger(limit) || limit < 1 || limit > 100 ||
      !["", "price", "-price", "createdAt", "-createdAt"].includes(sort)) {
    return res.status(400).json({ message: "Invalid sort, page or limit" });
  }

  try {
    const filter = {};
    for (const key of ["city", "type", "property"]) {
      if (!query[key]) continue;
      const choices = Post.schema.path(key).enumValues;
      if (typeof query[key] !== "string" || (choices.length && !choices.includes(query[key]))) {
        return res.status(400).json({ message: "Invalid listing filter" });
      }
      filter[key] = query[key];
    }
    for (const value of [query.bedroom, query.minPrice, query.maxPrice]) {
      if (value && (typeof value !== "string" || !/^\d+$/.test(value) || Number(value) > 2147483647)) {
        return res.status(400).json({ message: "Invalid numeric filter" });
      }
    }
    const bedroom = parseInt(query.bedroom, 10);
    const min = parseInt(query.minPrice, 10);
    const max = parseInt(query.maxPrice, 10);
    if (min > max) return res.status(400).json({ message: "Invalid price range" });
    if (Number.isInteger(bedroom)) filter.bedroom = bedroom;
    if (Number.isInteger(min)) filter.price = { $gte: min };
    if (Number.isInteger(max)) filter.price = { ...filter.price, $lte: max };
    if (query.search) {
      if (typeof query.search !== "string" || query.search.length > 100) {
        return res.status(400).json({ message: "Invalid search" });
      }
      const text = new RegExp(RegExp.escape(query.search), "i");
      filter.$or = [{ title: text }, { address: text }, { city: text }];
    }

    const listings = Post.find(filter).select([...postFields, "userId", "createdAt"]).lean();
    if (sort) {
      const direction = sort.startsWith("-") ? -1 : 1;
      listings.sort({ [sort.replace(/^-/, "")]: direction, _id: direction });
    }
    if (paginated) listings.skip(offset).limit(limit);

    // Lean results bypass the model's id virtual and JSON transform.
    const posts = await listings;
    return res.status(200).json(posts.map(({ _id, ...post }) => ({ ...post, id: String(_id) })));
  } catch {
    return res.status(500).json({ message: "Failed to get posts" });
  }
};

export const getPost = async (req, res) => {
  const { id } = req.params;
  try {
    const post = await Post.findById(id)
      .select([...postFields, "userId", "createdAt"])
      .populate({ path: "postDetail", model: PostDetail, select: [...detailFields, "postId"] })
      .populate({ path: "user", model: User, select: "username avatar" });

    if (!post) return res.status(404).json({ message: "Post not found" });
    if (!post.user) return res.status(500).json({ message: "Failed to get post" });

    let viewer;
    if (req.cookies?.token) {
      try {
        viewer = jwt.verify(req.cookies.token, process.env.JWT_SECRET_KEY).id;
      } catch {
        // An expired cookie does not prevent access to a public listing.
      }
    }
    const isSaved = viewer ? Boolean(await SavedPost.exists({ postId: id, userId: viewer })) : false;
    const result = post.toJSON();
    result.user.avatar ??= null;
    // Older listings may lack a detail document. The listing page reads its fields directly.
    result.postDetail ??= { desc: "" };
    for (const key of detailFields) result.postDetail[key] ??= null;
    return res.status(200).json({ ...result, isSaved });
  } catch (error) {
    if (error.name === "CastError") return res.status(400).json({ message: "Invalid post ID" });
    return res.status(500).json({ message: "Failed to get post" });
  }
};

export const addPost = async (req, res) => {
  try {
    const { postData, postDetail } = req.body ?? {};
    if (!postData || postDetail === null) return res.status(400).json({ message: "Invalid listing" });
    const data = { ...pickFields(postData, postFields), userId: req.userId };
    if (postDetail === undefined) return res.status(200).json(await Post.create(data));

    const post = await Post.db.transaction(async session => {
      const listing = await new Post(data).save({ session });
      const detail = pickFields(postDetail, detailFields);
      await new PostDetail({ ...detail, postId: listing._id }).save({ session });
      return listing;
    });
    return res.status(200).json(post);
  } catch (error) {
    if (["ValidationError", "CastError"].includes(error.name)) {
      return res.status(400).json({ message: "Invalid listing" });
    }
    return res.status(500).json({ message: "Failed to create post" });
  }
};

export const updatePost = async (req, res) => {
  const { id } = req.params;
  const failure = { message: "Failed to update posts" };
  try {
    const { postData = {}, postDetail } = req.body ?? {};
    if (!postData || postDetail === null) return res.status(400).json({ message: "Invalid listing" });
    const changes = pickFields(postData, postFields);
    const detailChanges = postDetail === undefined ? {} : pickFields(postDetail, detailFields);
    const editDetails = Object.keys(detailChanges).length > 0;
    if (!editDetails && !Object.keys(changes).length) {
      return res.status(400).json({ message: "No listing fields supplied" });
    }
    const update = async session => {
      const owned = { _id: id, userId: req.userId };
      // Only look up the reason for a miss when the owner-scoped operation failed.
      const matched = Object.keys(changes).length
        ? (await Post.updateOne(owned, { $set: changes }, { runValidators: true, session })).matchedCount
        : await Post.exists(owned).session(session);
      if (!matched) return (await Post.exists({ _id: id }).session(session)) ? 403 : 404;

      if (editDetails) {
        const detail = await PostDetail.findOne({ postId: id }).session(session);
        const target = detail ?? new PostDetail({ postId: id });
        target.set(detailChanges);
        await target.save({ session });
      }
      return 200;
    };
    const status = editDetails ? await Post.db.transaction(update) : await update(null);
    if (status === 403) return res.status(403).json({ message: "Not Authorized!" });
    if (status === 404) return res.status(404).json({ message: "Post not found" });
    return res.status(200).end();
  } catch (error) {
    if (["ValidationError", "CastError"].includes(error.name)) {
      return res.status(400).json({ message: "Invalid listing" });
    }
    return res.status(500).json(failure);
  }
};

export const deletePost = async (req, res) => {
  const { id } = req.params;
  const failure = { message: "Failed to delete post" };
  try {
    const status = await Post.db.transaction(async session => {
      const post = await Post.findById(id).select("userId").session(session);
      if (!post) return 404;
      if (!post.userId.equals(req.userId)) return 403;
      if (await SavedPost.exists({ postId: id }).session(session)) return 409;

      // A detail belongs exclusively to its listing. Keep other users' bookmarks intact.
      await Post.deleteOne({ _id: id, userId: req.userId }, { session }).orFail();
      await PostDetail.deleteOne({ postId: id }, { session });
      return 200;
    });
    if (status === 403) return res.status(403).json({ message: "Not Authorized!" });
    if (status === 404) return res.status(404).json({ message: "Post not found" });
    if (status === 409) return res.status(409).json({ message: "Post is still bookmarked" });
    return res.status(200).json({ message: "Post deleted" });
  } catch (error) {
    if (error.name === "CastError") return res.status(400).json({ message: "Invalid post ID" });
    return res.status(500).json(failure);
  }
};
