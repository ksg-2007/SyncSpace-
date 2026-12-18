const dns = require("node:dns");

dns.setServers(["8.8.8.8", "8.8.4.4"]);
require("dotenv").config();

const express = require("express");
const http = require("http");
const mongoose = require("mongoose");
const session = require("express-session");
const { MongoStore } = require("connect-mongo");
const bcrypt = require("bcryptjs");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
app.set("trust proxy", 1);
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI;

if (!MONGO_URI) {
  console.error("MONGO_URI is missing. Create a .env file using .env.example.");
  process.exit(1);
}

mongoose.connect(MONGO_URI)
  .then(() => console.log("Connected to MongoDB"))
  .catch((error) => {
    console.error("MongoDB connection failed:", error.message);
    process.exit(1);
  });

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true }
}, { timestamps: true });

const projectSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  description: { type: String, default: "", maxlength: 500 },
  type: { type: String, enum: ["personal", "team"], default: "personal" },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  members: [{
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    role: { type: String, enum: ["owner", "member"], default: "member" }
  }]
}, { timestamps: true });

const taskSchema = new mongoose.Schema({
  project: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true },
  title: { type: String, required: true, trim: true, maxlength: 140 },
  description: { type: String, default: "", maxlength: 1000 },
  status: { type: String, enum: ["Todo", "In Progress", "Review", "Completed"], default: "Todo" },
  priority: { type: String, enum: ["Low", "Medium", "High"], default: "Medium" },
  assignee: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  dueDate: { type: Date, default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }
}, { timestamps: true });

const activitySchema = new mongoose.Schema({
  project: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  message: { type: String, required: true, maxlength: 250 }
}, { timestamps: true });

const User = mongoose.model("User", userSchema);
const Project = mongoose.model("Project", projectSchema);
const Task = mongoose.model("Task", taskSchema);
const Activity = mongoose.model("Activity", activitySchema);

// Project code files are stored separately so large editor documents do not
// inflate the Project document itself.
const codeFileSchema = new mongoose.Schema({
  project: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true },
  path: { type: String, required: true, trim: true, maxlength: 180 },
  content: { type: String, default: "", maxlength: 500000 },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true }
}, { timestamps: true });

const messageSchema = new mongoose.Schema({
  project: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  text: { type: String, required: true, trim: true, maxlength: 3000 }
}, { timestamps: true });

const reviewSchema = new mongoose.Schema({
  project: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true },
  file: { type: mongoose.Schema.Types.ObjectId, ref: "CodeFile", default: null },
  filePath: { type: String, required: true, maxlength: 180 },
  title: { type: String, required: true, trim: true, maxlength: 140 },
  description: { type: String, default: "", maxlength: 2000 },
  snapshot: { type: String, default: "", maxlength: 500000 },
  author: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  status: { type: String, enum: ["Open", "Approved", "Changes requested"], default: "Open" },
  comments: [{ user: { type: mongoose.Schema.Types.ObjectId, ref: "User" }, text: { type: String, maxlength: 1500 }, createdAt: { type: Date, default: Date.now } }]
}, { timestamps: true });

const CodeFile = mongoose.model("CodeFile", codeFileSchema);
const Message = mongoose.model("Message", messageSchema);
const Review = mongoose.model("Review", reviewSchema);

const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
  resave: false,
  saveUninitialized: false,
  store: MongoStore.create({ mongoUrl: MONGO_URI, collectionName: "sessions" }),
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 7 * 24 * 60 * 60 * 1000
  }
});

app.use(express.json({ limit: "1mb" }));
app.use(sessionMiddleware);
app.use(express.static(path.join(__dirname, "public")));

io.engine.use(sessionMiddleware);

function requireLogin(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ message: "Please log in first." });
  next();
}

async function getProjectAccess(projectId, userId) {
  if (!mongoose.isValidObjectId(projectId)) return null;
  return Project.findOne({
    _id: projectId,
    "members.user": userId
  });
}

async function addActivity(projectId, userId, message) {
  const activity = await Activity.create({ project: projectId, user: userId, message });
  const populated = await Activity.findById(activity._id).populate("user", "name");
  io.to(String(projectId)).emit("activity:new", populated);
  return populated;
}

io.on("connection", (socket) => {
  const userId = socket.request.session?.userId;
  if (!userId) return;

  socket.on("project:join", async (projectId) => {
    try {
      const project = await getProjectAccess(projectId, userId);
      if (project) socket.join(String(project._id));
    } catch (error) {
      console.error("Socket room error:", error.message);
    }
  });

  socket.on("chat:send", async ({ projectId, text }) => {
    try {
      const project = await getProjectAccess(projectId, userId);
      const cleanText = String(text || "").trim();
      if (!project || !cleanText || cleanText.length > 3000) return;
      const message = await Message.create({ project: project._id, user: userId, text: cleanText });
      const populated = await Message.findById(message._id).populate("user", "name email");
      io.to(String(project._id)).emit("chat:new", populated);
    } catch (error) {
      console.error("Chat message error:", error.message);
    }
  });
});

app.post("/api/auth/register", async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (name.length < 2) return res.status(400).json({ message: "Name must contain at least 2 characters." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: "Enter a valid email address." });
    if (password.length < 8) return res.status(400).json({ message: "Password must be at least 8 characters." });

    const existing = await User.findOne({ email });
    if (existing) return res.status(409).json({ message: "An account with this email already exists." });

    const hashedPassword = await bcrypt.hash(password, 12);
    const user = await User.create({ name, email, password: hashedPassword });
    req.session.userId = String(user._id);
    res.status(201).json({ user: { id: user._id, name: user.name, email: user.email } });
  } catch (error) {
    res.status(500).json({ message: "Could not create account." });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const user = await User.findOne({ email });
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ message: "Email or password is incorrect." });
    }
    req.session.userId = String(user._id);
    res.json({ user: { id: user._id, name: user.name, email: user.email } });
  } catch (error) {
    res.status(500).json({ message: "Could not log in." });
  }
});

app.post("/api/auth/logout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("connect.sid");
    res.json({ message: "Logged out." });
  });
});

app.get("/api/auth/me", requireLogin, async (req, res) => {
  const user = await User.findById(req.session.userId).select("name email");
  if (!user) return res.status(401).json({ message: "Account not found." });
  res.json({ user: { id: user._id, name: user.name, email: user.email } });
});

app.get("/api/projects", requireLogin, async (req, res) => {
  const projects = await Project.find({ "members.user": req.session.userId })
    .populate("owner", "name email")
    .populate("members.user", "name email")
    .sort({ updatedAt: -1 });
  res.json({ projects });
});

app.post("/api/projects", requireLogin, async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const description = String(req.body.description || "").trim();
    const type = req.body.type === "team" ? "team" : "personal";
    if (name.length < 2) return res.status(400).json({ message: "Project name must contain at least 2 characters." });

    const project = await Project.create({
      name, description, type, owner: req.session.userId,
      members: [{ user: req.session.userId, role: "owner" }]
    });
    await addActivity(project._id, req.session.userId, `created the project "${project.name}"`);
    const result = await Project.findById(project._id).populate("owner", "name email").populate("members.user", "name email");
    res.status(201).json({ project: result });
  } catch (error) {
    res.status(500).json({ message: "Could not create project." });
  }
});

app.post("/api/projects/:id/members", requireLogin, async (req, res) => {
  try {
    const project = await Project.findOne({ _id: req.params.id, owner: req.session.userId });
    if (!project) return res.status(404).json({ message: "Project not found or you are not the owner." });

    const email = String(req.body.email || "").trim().toLowerCase();
    const user = await User.findOne({ email });
    if (!user) return res.status(404).json({ message: "No SyncSpace account found for that email." });
    if (project.members.some((member) => String(member.user) === String(user._id))) {
      return res.status(409).json({ message: "This person is already a project member." });
    }
    project.members.push({ user: user._id, role: "member" });
    await project.save();
    await addActivity(project._id, req.session.userId, `added ${user.name} to the project`);
    const result = await Project.findById(project._id).populate("owner", "name email").populate("members.user", "name email");
    res.json({ project: result });
  } catch (error) {
    res.status(500).json({ message: "Could not add project member." });
  }
});

app.get("/api/projects/:id", requireLogin, async (req, res) => {
  const project = await getProjectAccess(req.params.id, req.session.userId);
  if (!project) return res.status(404).json({ message: "Project not found." });

  const [tasks, activities] = await Promise.all([
    Task.find({ project: project._id }).populate("assignee", "name email").populate("createdBy", "name").sort({ createdAt: -1 }),
    Activity.find({ project: project._id }).populate("user", "name").sort({ createdAt: -1 }).limit(20)
  ]);
  const populatedProject = await Project.findById(project._id).populate("owner", "name email").populate("members.user", "name email");
  res.json({ project: populatedProject, tasks, activities });
});

app.post("/api/projects/:id/tasks", requireLogin, async (req, res) => {
  try {
    const project = await getProjectAccess(req.params.id, req.session.userId);
    if (!project) return res.status(404).json({ message: "Project not found." });

    const title = String(req.body.title || "").trim();
    if (!title) return res.status(400).json({ message: "Task title is required." });

    let assignee = null;
    if (req.body.assignee) {
      const isMember = project.members.some((member) => String(member.user) === String(req.body.assignee));
      if (!isMember) return res.status(400).json({ message: "Assignee must be a project member." });
      assignee = req.body.assignee;
    }

    const task = await Task.create({
      project: project._id, title,
      description: String(req.body.description || "").trim(),
      priority: ["Low", "Medium", "High"].includes(req.body.priority) ? req.body.priority : "Medium",
      assignee,
      dueDate: req.body.dueDate ? new Date(req.body.dueDate) : null,
      createdBy: req.session.userId
    });
    const populated = await Task.findById(task._id).populate("assignee", "name email").populate("createdBy", "name");
    await addActivity(project._id, req.session.userId, `created the task "${task.title}"`);
    io.to(String(project._id)).emit("task:created", populated);
    res.status(201).json({ task: populated });
  } catch (error) {
    res.status(500).json({ message: "Could not create task." });
  }
});

app.patch("/api/tasks/:id", requireLogin, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid task ID." });
    const task = await Task.findById(req.params.id);
    if (!task) return res.status(404).json({ message: "Task not found." });
    const project = await getProjectAccess(task.project, req.session.userId);
    if (!project) return res.status(403).json({ message: "You do not have access to this task." });

    const allowedStatuses = ["Todo", "In Progress", "Review", "Completed"];
    if (req.body.status && allowedStatuses.includes(req.body.status)) task.status = req.body.status;
    if (typeof req.body.title === "string" && req.body.title.trim()) task.title = req.body.title.trim();
    if (["Low", "Medium", "High"].includes(req.body.priority)) task.priority = req.body.priority;
    if (req.body.assignee !== undefined) {
      if (req.body.assignee === null || req.body.assignee === "") task.assignee = null;
      else if (project.members.some((member) => String(member.user) === String(req.body.assignee))) task.assignee = req.body.assignee;
      else return res.status(400).json({ message: "Assignee must be a project member." });
    }
    if (req.body.dueDate !== undefined) task.dueDate = req.body.dueDate ? new Date(req.body.dueDate) : null;

    await task.save();
    const populated = await Task.findById(task._id).populate("assignee", "name email").populate("createdBy", "name");
    await addActivity(project._id, req.session.userId, `updated the task "${task.title}"`);
    io.to(String(project._id)).emit("task:updated", populated);
    res.json({ task: populated });
  } catch (error) {
    res.status(500).json({ message: "Could not update task." });
  }
});

app.delete("/api/tasks/:id", requireLogin, async (req, res) => {
  try {
    const task = await Task.findById(req.params.id);
    if (!task) return res.status(404).json({ message: "Task not found." });
    const project = await getProjectAccess(task.project, req.session.userId);
    if (!project) return res.status(403).json({ message: "You do not have access to this task." });
    await Task.deleteOne({ _id: task._id });
    await addActivity(project._id, req.session.userId, `deleted the task "${task.title}"`);
    io.to(String(project._id)).emit("task:deleted", { id: String(task._id) });
    res.json({ message: "Task deleted." });
  } catch (error) {
    res.status(500).json({ message: "Could not delete task." });
  }
});

app.get("/api/projects/:id/activities", requireLogin, async (req, res) => {
  const project = await getProjectAccess(req.params.id, req.session.userId);
  if (!project) return res.status(404).json({ message: "Project not found." });
  const activities = await Activity.find({ project: project._id }).populate("user", "name").sort({ createdAt: -1 }).limit(30);
  res.json({ activities });
});

// Browser code editor API
app.get("/api/projects/:id/files", requireLogin, async (req, res) => {
  const project = await getProjectAccess(req.params.id, req.session.userId);
  if (!project) return res.status(404).json({ message: "Project not found." });
  const files = await CodeFile.find({ project: project._id }).populate("updatedBy", "name").sort({ path: 1 });
  res.json({ files });
});

app.post("/api/projects/:id/files", requireLogin, async (req, res) => {
  try {
    const project = await getProjectAccess(req.params.id, req.session.userId);
    if (!project) return res.status(404).json({ message: "Project not found." });
    const filePath = String(req.body.path || "").trim().replace(/\\/g, "/");
    if (!filePath || filePath.startsWith("/") || filePath.split("/").includes("..")) return res.status(400).json({ message: "Enter a valid relative file path." });
    const alreadyExists = await CodeFile.findOne({ project: project._id, path: filePath });
    if (alreadyExists) return res.status(409).json({ message: "A file with that path already exists." });
    const file = await CodeFile.create({ project: project._id, path: filePath, content: String(req.body.content || ""), updatedBy: req.session.userId });
    await addActivity(project._id, req.session.userId, `created the code file "${file.path}"`);
    const populated = await CodeFile.findById(file._id).populate("updatedBy", "name");
    io.to(String(project._id)).emit("file:changed", populated);
    res.status(201).json({ file: populated });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: "A file with that path already exists." });
    res.status(500).json({ message: "Could not create file." });
  }
});

app.put("/api/files/:id", requireLogin, async (req, res) => {
  try {
    const file = await CodeFile.findById(req.params.id);
    if (!file) return res.status(404).json({ message: "File not found." });
    const project = await getProjectAccess(file.project, req.session.userId);
    if (!project) return res.status(403).json({ message: "You do not have access to this file." });
    if (typeof req.body.content !== "string" || req.body.content.length > 500000) return res.status(400).json({ message: "File content is missing or too large." });
    file.content = req.body.content;
    file.updatedBy = req.session.userId;
    await file.save();
    await addActivity(project._id, req.session.userId, `updated the code file "${file.path}"`);
    const populated = await CodeFile.findById(file._id).populate("updatedBy", "name");
    io.to(String(project._id)).emit("file:changed", populated);
    res.json({ file: populated });
  } catch (error) {
    res.status(500).json({ message: "Could not save file." });
  }
});

app.delete("/api/files/:id", requireLogin, async (req, res) => {
  const file = await CodeFile.findById(req.params.id);
  if (!file) return res.status(404).json({ message: "File not found." });
  const project = await getProjectAccess(file.project, req.session.userId);
  if (!project) return res.status(403).json({ message: "You do not have access to this file." });
  await CodeFile.deleteOne({ _id: file._id });
  await addActivity(project._id, req.session.userId, `deleted the code file "${file.path}"`);
  io.to(String(project._id)).emit("file:deleted", { id: String(file._id) });
  res.json({ message: "File deleted." });
});

// Project chat history; live messages are delivered through Socket.IO.
app.get("/api/projects/:id/messages", requireLogin, async (req, res) => {
  const project = await getProjectAccess(req.params.id, req.session.userId);
  if (!project) return res.status(404).json({ message: "Project not found." });
  const messages = await Message.find({ project: project._id }).populate("user", "name email").sort({ createdAt: -1 }).limit(100);
  res.json({ messages: messages.reverse() });
});

// Code review requests capture a snapshot so reviewers see the submitted version.
app.get("/api/projects/:id/reviews", requireLogin, async (req, res) => {
  const project = await getProjectAccess(req.params.id, req.session.userId);
  if (!project) return res.status(404).json({ message: "Project not found." });
  const reviews = await Review.find({ project: project._id }).populate("author", "name email").populate("comments.user", "name").sort({ createdAt: -1 });
  res.json({ reviews });
});

app.post("/api/projects/:id/reviews", requireLogin, async (req, res) => {
  try {
    const project = await getProjectAccess(req.params.id, req.session.userId);
    if (!project) return res.status(404).json({ message: "Project not found." });
    const title = String(req.body.title || "").trim();
    const filePath = String(req.body.filePath || "").trim();
    if (!title || !filePath) return res.status(400).json({ message: "Review title and file are required." });
    const file = await CodeFile.findOne({ _id: req.body.fileId, project: project._id });
    if (!file) return res.status(404).json({ message: "Choose a project file first." });
    const review = await Review.create({ project: project._id, file: file._id, filePath: file.path, title, description: String(req.body.description || ""), snapshot: file.content, author: req.session.userId });
    await addActivity(project._id, req.session.userId, `requested a code review for "${file.path}"`);
    const populated = await Review.findById(review._id).populate("author", "name email").populate("comments.user", "name");
    io.to(String(project._id)).emit("review:changed", populated);
    res.status(201).json({ review: populated });
  } catch (error) {
    res.status(500).json({ message: "Could not create review request." });
  }
});

app.post("/api/reviews/:id/comments", requireLogin, async (req, res) => {
  try {
    const review = await Review.findById(req.params.id);
    if (!review) return res.status(404).json({ message: "Review not found." });
    const project = await getProjectAccess(review.project, req.session.userId);
    if (!project) return res.status(403).json({ message: "You do not have access to this review." });
    const text = String(req.body.text || "").trim();
    if (!text || text.length > 1500) return res.status(400).json({ message: "Enter a comment up to 1500 characters." });
    review.comments.push({ user: req.session.userId, text });
    if (["Approved", "Changes requested"].includes(req.body.status)) review.status = req.body.status;
    await review.save();
    const populated = await Review.findById(review._id).populate("author", "name email").populate("comments.user", "name");
    io.to(String(project._id)).emit("review:changed", populated);
    res.json({ review: populated });
  } catch (error) {
    res.status(500).json({ message: "Could not update review." });
  }
});

app.get("*", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

const sessionCheck = (socket, next) => {
  if (socket.request.session?.userId) return next();
  next(new Error("Authentication required"));
};
io.use(sessionCheck);

server.listen(PORT, () => console.log(`SyncSpace running on port ${PORT}`));