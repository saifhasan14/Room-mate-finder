import jwt from "jsonwebtoken";

export const shouldBeLoggedIn = async (req, res) => {
  res.status(200).json({ message: "You are Authenticated" });
};

export const shouldBeAdmin = async (req, res) => {
  const token = req.cookies.token;

  if (!token) return res.status(401).json({ message: "Not Authenticated!" });

  return jwt.verify(token, process.env.JWT_SECRET_KEY, (err, payload) => {
    if (err) return res.status(403).json({ message: "Token is not Valid!" });
    if (payload.isAdmin !== true) {
      return res.status(403).json({ message: "Not authorized!" });
    }
    return res.status(200).json({ message: "You are Authenticated" });
  });
};
