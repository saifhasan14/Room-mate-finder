import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import User from "../models/User.js";
import { userInfo } from "../lib/userInfo.js";

function sendSession(res, user) {
  // Preserve the existing numeric lifetime for both APIs during this migration.
  const age = 1000 * 60 * 60 * 24 * 7;
  const token = jwt.sign(
    { id: user.id, isAdmin: false },
    process.env.JWT_SECRET_KEY,
    { expiresIn: age }
  );
  return res.cookie("token", token, { httpOnly: true, maxAge: age })
    .status(200).json(userInfo(user));
}

export const register = async (req, res) => {
  const { username, email, password } = req.body ?? {};
  const duplicate = { message: "Username or Email already exist" };
  const failure = { message: "Failed to create user!" };

  if (![username, email, password].every(value => typeof value === "string")) {
    return res.status(500).json(failure);
  }

  try {
    if (await User.exists({ $or: [{ username }, { email }] })) {
      return res.status(400).json(duplicate);
    }

    const user = await User.create({
      username,
      email,
      password: await bcrypt.hash(password, 10)
    });
    return sendSession(res, user);
  } catch (error) {
    // A concurrent registration can win after the initial duplicate check.
    if (error.code === 11000) return res.status(400).json(duplicate);
    return res.status(500).json(failure);
  }
};

export const login = async (req, res) => {
  const { username, password } = req.body ?? {};
  if (!username || !password) {
    return res.status(400).json({ message: "Credentials Required!" });
  }

  const invalid = { message: "Invalid Credentials!" };
  if (typeof username !== "string" || typeof password !== "string") {
    return res.status(400).json(invalid);
  }

  try {
    const user = await User.findOne({ username }).select("+password");
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(400).json(invalid);
    }
    return sendSession(res, user);
  } catch {
    return res.status(500).json({ message: "Failed to login!" });
  }
};

export const logout = (req, res) => {
  res.clearCookie("token").status(200).json({ message: "Logout Successful" });
};
