const authView = document.getElementById("authView");
const appView = document.getElementById("appView");
const authForm = document.getElementById("authForm");
const authTitle = document.getElementById("authTitle");
const authSubtitle = document.getElementById("authSubtitle");
const authSubmit = document.getElementById("authSubmit");
const nameField = document.getElementById("nameField");
const switchText = document.getElementById("switchText");
const switchAuth = document.getElementById("switchAuth");
const toast = document.getElementById("toast");

let isRegister = false;
let currentUser = null;
let projects = [];
let currentProject = null;
let currentTasks = [];
let socket = null;
let toastTimer = null;
let monacoEditor = null;
let codeFiles = [];
let activeCodeFile = null;
let monacoReady = false;
let activeProjectTab = "board";

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2800);
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    credentials: "same-origin"
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Something went wrong.");
  return data;
}

function setAuthMode(register) {
  isRegister = register;
  authTitle.textContent = register ? "Create your account" : "Sign in";
  authSubtitle.textContent = register ? "Set up your personal developer space." : "Continue where your team left off.";
  authSubmit.innerHTML = register ? 'Create account <span>→</span>' : 'Sign in <span>→</span>';
  nameField.classList.toggle("hidden", !register);
  document.getElementById("name").required = register;
  document.getElementById("password").autocomplete = register ? "new-password" : "current-password";
  switchText.textContent = register ? "Already have an account?" : "New to SyncSpace?";
  switchAuth.textContent = register ? "Sign in" : "Create an account";
}

switchAuth.addEventListener("click", () => setAuthMode(!isRegister));

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const body = {
    name: document.getElementById("name").value.trim(),
    email: document.getElementById("email").value.trim(),
    password: document.getElementById("password").value
  };
  try {
    const endpoint = isRegister ? "/api/auth/register" : "/api/auth/login";
    const result = await api(endpoint, { method: "POST", body: JSON.stringify(body) });
    currentUser = result.user;
    await showApplication();
  } catch (error) {
    showToast(error.message);
  }
});

async function showApplication() {
  authView.classList.add("hidden");
  appView.classList.remove("hidden");
  document.getElementById("userName").textContent = currentUser.name;
  document.getElementById("userEmail").textContent = currentUser.email;
  document.getElementById("avatar").textContent = currentUser.name.charAt(0).toUpperCase();
  document.getElementById("topAvatar").textContent = currentUser.name.charAt(0).toUpperCase();
  document.getElementById("welcomeName").textContent = currentUser.name.split(" ")[0];
  socket = io();
  socket.on("connect", () => {
    if (currentProject) socket.emit("project:join", currentProject._id);
  });
  socket.on("task:created", (task) => {
    if (currentProject && String(task.project) === String(currentProject._id)) {
      upsertTask(task);
      renderProject();
    }
    loadProjects();
  });
  socket.on("task:updated", (task) => {
    if (currentProject && String(task.project) === String(currentProject._id)) {
      upsertTask(task);
      renderProject();
    }
    loadProjects();
  });
  socket.on("task:deleted", ({ id }) => {
    currentTasks = currentTasks.filter((task) => String(task._id) !== String(id));
    renderProject();
    loadProjects();
  });
  socket.on("activity:new", (activity) => {
    if (currentProject && String(activity.project) === String(currentProject._id)) {
      loadProject(currentProject._id, false);
    }
    loadProjects();
  });
  socket.on("chat:new", (message) => {
    if (currentProject && String(message.project) === String(currentProject._id)) appendChatMessage(message);
  });
  socket.on("file:changed", (file) => {
    if (currentProject && String(file.project) === String(currentProject._id)) loadCodeFiles();
  });
  socket.on("file:deleted", () => loadCodeFiles());
  socket.on("review:changed", () => {
    if (currentProject) loadReviews();
  });
  await loadProjects();
  showPage("overview");
}

function upsertTask(task) {
  const index = currentTasks.findIndex((item) => String(item._id) === String(task._id));
  if (index >= 0) currentTasks[index] = task;
  else currentTasks.unshift(task);
}

async function loadProjects() {
  try {
    const result = await api("/api/projects");
    projects = result.projects;
    await renderOverview();
    renderProjects();
    renderMyTasks();
  } catch (error) {
    showToast(error.message);
  }
}

function projectProgress(projectId) {
  const list = allKnownTasks.filter((task) => String(task.project) === String(projectId));
  if (!list.length) return 0;
  return Math.round(list.filter((task) => task.status === "Completed").length / list.length * 100);
}

let allKnownTasks = [];
let allKnownActivities = [];

async function refreshAllTasks() {
  const projectResults = await Promise.all(projects.map(async (project) => {
    try {
      return await api(`/api/projects/${project._id}`);
    } catch {
      return { tasks: [], activities: [] };
    }
  }));
  allKnownTasks = projectResults.flatMap((result) => result.tasks || []);
  allKnownActivities = projectResults.flatMap((result) => result.activities || [])
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 8);
}

async function renderOverview() {
  await refreshAllTasks();
  document.getElementById("projectCount").textContent = projects.length;
  const mine = allKnownTasks.filter((task) => task.assignee && String(task.assignee._id) === String(currentUser.id));
  document.getElementById("openCount").textContent = mine.filter((task) => task.status !== "Completed").length;
  document.getElementById("completedCount").textContent = mine.filter((task) => task.status === "Completed").length;
  document.getElementById("overdueCount").textContent = mine.filter(isOverdue).length;
  document.getElementById("recentProjects").innerHTML = projects.slice(0, 3).map(projectCard).join("") || emptyMessage("No projects yet. Create your first workspace.");
  renderActivities("overviewActivity", allKnownActivities);
}

function isOverdue(task) {
  return task.dueDate && new Date(task.dueDate) < new Date() && task.status !== "Completed";
}

function projectCard(project) {
  const percent = projectProgress(project._id);
  const memberCount = project.members ? project.members.length : 1;
  return `<article class="project-card" data-project="${project._id}">
    <div class="project-card-top"><span class="project-symbol">S</span><span class="project-type">${escapeHTML(project.type)} workspace</span></div>
    <h4>${escapeHTML(project.name)}</h4>
    <p>${escapeHTML(project.description || "A space to make meaningful progress.")}</p>
    <div class="progress-row"><span>${memberCount} member${memberCount === 1 ? "" : "s"}</span><strong>${percent}%</strong></div>
    <div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div>
  </article>`;
}

function renderProjects() {
  document.getElementById("allProjects").innerHTML = projects.map(projectCard).join("") || emptyMessage("Your projects will appear here.");
  document.querySelectorAll("[data-project]").forEach((card) => {
    card.addEventListener("click", () => loadProject(card.dataset.project));
  });
  document.querySelectorAll("#recentProjects [data-project]").forEach((card) => {
    card.addEventListener("click", () => loadProject(card.dataset.project));
  });
}

function renderMyTasks() {
  const mine = allKnownTasks.filter((task) => task.assignee && String(task.assignee._id) === String(currentUser.id));
  document.getElementById("myTasks").innerHTML = mine.map((task) => {
    const project = projects.find((item) => String(item._id) === String(task.project));
    return `<div class="task-card"><h4>${escapeHTML(task.title)}</h4><p>${escapeHTML(project?.name || "Project")}</p><div class="task-meta"><span class="priority ${task.priority}">${task.priority}</span><span>${task.status}</span></div></div>`;
  }).join("") || emptyMessage("No tasks assigned to you yet.");
}

async function loadProject(id, joinRoom = true) {
  try {
    const result = await api(`/api/projects/${id}`);
    currentProject = result.project;
    currentTasks = result.tasks;
    if (socket && joinRoom) socket.emit("project:join", id);
    renderProject(result.activities);
    showPage("project");
    switchProjectTab("board");
  } catch (error) {
    showToast(error.message);
  }
}

function renderProject(activities = []) {
  if (!currentProject) return;
  document.getElementById("detailProjectName").textContent = currentProject.name;
  document.getElementById("detailProjectDescription").textContent = currentProject.description || "Your shared space for focused progress.";
  const completed = currentTasks.filter((task) => task.status === "Completed").length;
  const overdue = currentTasks.filter(isOverdue).length;
  const percent = currentTasks.length ? Math.round(completed / currentTasks.length * 100) : 0;
  document.getElementById("projectMetrics").innerHTML = `
    <div class="metric"><small>Tasks completed</small><strong>${completed}/${currentTasks.length}</strong></div>
    <div class="metric"><small>Project progress</small><strong>${percent}%</strong></div>
    <div class="metric"><small>Overdue tasks</small><strong>${overdue}</strong></div>`;
  const statuses = ["Todo", "In Progress", "Review", "Completed"];
  document.getElementById("taskBoard").innerHTML = statuses.map((status) => {
    const tasks = currentTasks.filter((task) => task.status === status);
    return `<section class="task-column"><div class="column-title"><span>${status === "Todo" ? "To Do" : status}</span><span class="column-count">${tasks.length}</span></div>
      ${tasks.map(taskCard).join("") || '<p class="muted small">No tasks here yet.</p>'}</section>`;
  }).join("");
  document.querySelectorAll("[data-task-status]").forEach((select) => {
    select.addEventListener("change", () => updateTask(select.dataset.taskStatus, { status: select.value }));
  });
  document.querySelectorAll("[data-delete-task]").forEach((button) => {
    button.addEventListener("click", () => deleteTask(button.dataset.deleteTask));
  });
  renderWorkload();
  renderActivities("projectActivity", activities);
  fillAssignees();
}

function taskCard(task) {
  const due = task.dueDate ? new Date(task.dueDate).toLocaleDateString() : "No due date";
  const assignee = task.assignee?.name || "Unassigned";
  return `<article class="task-card"><h4>${escapeHTML(task.title)}</h4>${task.description ? `<p>${escapeHTML(task.description)}</p>` : ""}
    <div class="task-meta"><span class="priority ${task.priority}">${task.priority}</span><span>${escapeHTML(assignee)}</span></div>
    <div class="task-meta"><span>${due}</span></div>
    <select aria-label="Change task status" data-task-status="${task._id}">
      ${["Todo","In Progress","Review","Completed"].map((status) => `<option value="${status}" ${task.status === status ? "selected" : ""}>${status === "Todo" ? "To Do" : status}</option>`).join("")}
    </select>
    <div class="task-actions"><button class="delete-task" data-delete-task="${task._id}">Delete task</button></div>
  </article>`;
}

function renderWorkload() {
  const members = currentProject.members || [];
  const html = members.map((member) => {
    const person = member.user;
    const count = currentTasks.filter((task) => task.assignee && String(task.assignee._id) === String(person._id) && task.status !== "Completed").length;
    const width = Math.min(count * 12, 100);
    const label = count >= 7 ? "High workload" : count >= 4 ? "Moderate" : "Balanced";
    return `<div class="workload-row"><div class="workload-top"><strong>${escapeHTML(person.name)}</strong><span>${count} open · ${label}</span></div><div class="progress-track"><div class="progress-fill" style="width:${width}%"></div></div></div>`;
  }).join("");
  document.getElementById("workloadPanel").innerHTML = html || '<p class="muted small">No team members yet.</p>';
}

function renderActivities(targetId, activities) {
  const target = document.getElementById(targetId);
  if (!target) return;
  target.innerHTML = activities.map((item) => {
    const name = item.user?.name || "A teammate";
    const date = new Date(item.createdAt).toLocaleString();
    return `<div class="activity-item"><span class="activity-dot"></span><div><p><strong>${escapeHTML(name)}</strong> ${escapeHTML(item.message)}</p><small>${date}</small></div></div>`;
  }).join("") || '<p class="muted small">Your activity will appear here as work gets done.</p>';
}

function emptyMessage(message) {
  return `<div class="empty-state">${escapeHTML(message)}</div>`;
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}

function showPage(page) {
  document.querySelectorAll(".page").forEach((element) => element.classList.add("hidden"));
  const pageElement = document.getElementById(`${page}Page`);
  if (pageElement) pageElement.classList.remove("hidden");
  document.querySelectorAll(".nav-link[data-page]").forEach((button) => button.classList.toggle("active", button.dataset.page === page));
  document.getElementById("pageTitle").textContent = page === "project" ? "Project workspace" : page.charAt(0).toUpperCase() + page.slice(1);
  document.getElementById("sidebar").classList.remove("open");
}

document.querySelectorAll(".nav-link[data-page]").forEach((button) => {
  button.addEventListener("click", () => showPage(button.dataset.page));
});
document.querySelectorAll("[data-goto]").forEach((button) => {
  button.addEventListener("click", () => showPage(button.dataset.goto));
});

function openDialog(id) {
  document.getElementById(id).showModal();
}
document.querySelectorAll(".close-dialog").forEach((button) => {
  button.addEventListener("click", () => button.closest("dialog").close());
});
document.getElementById("newProjectButton").addEventListener("click", () => openDialog("projectDialog"));
document.getElementById("projectsNewButton").addEventListener("click", () => openDialog("projectDialog"));
document.getElementById("newTaskButton").addEventListener("click", () => {
  if (!currentProject) return;
  openDialog("taskDialog");
});
document.getElementById("addMemberButton").addEventListener("click", () => {
  if (!currentProject) return;
  const isOwner = String(currentProject.owner._id) === String(currentUser.id);
  if (!isOwner) return showToast("Only the project owner can add members.");
  openDialog("memberDialog");
});
document.getElementById("backProjects").addEventListener("click", () => showPage("projects"));
document.getElementById("menuButton").addEventListener("click", () => document.getElementById("sidebar").classList.toggle("open"));

document.getElementById("projectForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const result = await api("/api/projects", {
      method: "POST",
      body: JSON.stringify({
        name: document.getElementById("projectName").value.trim(),
        description: document.getElementById("projectDescription").value.trim(),
        type: document.getElementById("projectType").value
      })
    });
    document.getElementById("projectDialog").close();
    event.target.reset();
    await loadProjects();
    await loadProject(result.project._id);
    showToast("Your workspace is ready.");
  } catch (error) {
    showToast(error.message);
  }
});

function fillAssignees() {
  const select = document.getElementById("taskAssignee");
  if (!currentProject) return;
  select.innerHTML = '<option value="">Unassigned</option>' + currentProject.members.map((member) =>
    `<option value="${member.user._id}">${escapeHTML(member.user.name)}</option>`
  ).join("");
}

document.getElementById("taskForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentProject) return;
  try {
    await api(`/api/projects/${currentProject._id}/tasks`, {
      method: "POST",
      body: JSON.stringify({
        title: document.getElementById("taskTitle").value.trim(),
        description: document.getElementById("taskDescription").value.trim(),
        priority: document.getElementById("taskPriority").value,
        dueDate: document.getElementById("taskDueDate").value || null,
        assignee: document.getElementById("taskAssignee").value || null
      })
    });
    document.getElementById("taskDialog").close();
    event.target.reset();
    await loadProject(currentProject._id, false);
    await loadProjects();
    showToast("Task added.");
  } catch (error) {
    showToast(error.message);
  }
});

async function updateTask(taskId, changes) {
  try {
    await api(`/api/tasks/${taskId}`, { method: "PATCH", body: JSON.stringify(changes) });
    showToast("Task updated.");
  } catch (error) {
    showToast(error.message);
    if (currentProject) loadProject(currentProject._id, false);
  }
}

async function deleteTask(taskId) {
  if (!confirm("Delete this task?")) return;
  try {
    await api(`/api/tasks/${taskId}`, { method: "DELETE" });
    currentTasks = currentTasks.filter((task) => String(task._id) !== String(taskId));
    renderProject();
    await loadProjects();
    showToast("Task deleted.");
  } catch (error) {
    showToast(error.message);
  }
}

document.getElementById("memberForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!currentProject) return;
  try {
    await api(`/api/projects/${currentProject._id}/members`, {
      method: "POST",
      body: JSON.stringify({ email: document.getElementById("memberEmail").value.trim() })
    });
    document.getElementById("memberDialog").close();
    event.target.reset();
    await loadProject(currentProject._id, false);
    await loadProjects();
    showToast("Member added to the project.");
  } catch (error) {
    showToast(error.message);
  }
});

document.getElementById("logoutButton").addEventListener("click", async () => {
  try { await api("/api/auth/logout", { method: "POST" }); } catch {}
  if (socket) socket.disconnect();
  currentUser = null;
  projects = [];
  currentProject = null;
  currentTasks = [];
  appView.classList.add("hidden");
  authView.classList.remove("hidden");
  authForm.reset();
  setAuthMode(false);
});

async function start() {
  try {
    const result = await api("/api/auth/me");
    currentUser = result.user;
    await showApplication();
  } catch {
    authView.classList.remove("hidden");
    appView.classList.add("hidden");
  }
}
// Project tools: editor, real-time chat, peer review and meetings.
function switchProjectTab(tab) {
  activeProjectTab = tab;
  document.querySelectorAll("[data-project-tab]").forEach((button) => button.classList.toggle("active", button.dataset.projectTab === tab));
  ["projectBoardPanel", "editorPanel", "chatPanel", "reviewsPanel", "meetingsPanel"].forEach((id) => document.getElementById(id)?.classList.add("hidden"));
  const panelId = ({ board: "projectBoardPanel", editor: "editorPanel", chat: "chatPanel", reviews: "reviewsPanel", meetings: "meetingsPanel" })[tab];
  document.getElementById(panelId)?.classList.remove("hidden");
  if (!currentProject) return;
  if (tab === "editor") { loadCodeFiles(); initializeMonaco(); }
  if (tab === "chat") loadChatMessages();
  if (tab === "reviews") { loadCodeFiles().then(loadReviews); }
}
document.querySelectorAll("[data-project-tab]").forEach((button) => button.addEventListener("click", () => switchProjectTab(button.dataset.projectTab)));

function initializeMonaco() {
  if (monacoReady || typeof window.require !== "function") return;
  window.require.config({ paths: { vs: "https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.52.2/min/vs" } });
  window.require(["vs/editor/editor.main"], () => {
    const host = document.getElementById("monacoEditor");
    if (!host || monacoEditor) return;
    monacoEditor = monaco.editor.create(host, {
      value: "// Welcome to SyncSpace\\n// Create a file to start writing code.\\n",
      language: "javascript", theme: "vs", automaticLayout: true,
      minimap: { enabled: false }, fontSize: 13, roundedSelection: true,
      scrollBeyondLastLine: false, padding: { top: 14 }
    });
    monacoReady = true;
  }, (error) => showToast("The code editor could not load. Check your internet connection."));
}
function editorLanguage(filePath) {
  const ext = String(filePath || "").split(".").pop().toLowerCase();
  return ({ js: "javascript", jsx: "javascript", ts: "typescript", tsx: "typescript", html: "html", css: "css", json: "json", py: "python", java: "java", c: "c", cpp: "cpp", md: "markdown", sql: "sql", xml: "xml", sh: "shell", yml: "yaml", yaml: "yaml" })[ext] || "plaintext";
}
async function loadCodeFiles() {
  if (!currentProject) return;
  try {
    const result = await api(`/api/projects/${currentProject._id}/files`);
    codeFiles = result.files || [];
    renderCodeFiles();
  } catch (error) { showToast(error.message); }
}
function renderCodeFiles() {
  const list = document.getElementById("codeFileList");
  if (!list) return;
  list.innerHTML = codeFiles.map(file => `<button class="code-file ${activeCodeFile && String(activeCodeFile._id) === String(file._id) ? "active" : ""}" data-code-file="${file._id}"><span>▤</span>${escapeHTML(file.path)}</button>`).join("") || '<p class="muted small" style="padding:10px">No files yet. Create your first file.</p>';
  list.querySelectorAll("[data-code-file]").forEach(button => button.addEventListener("click", () => openCodeFile(button.dataset.codeFile)));
  const select = document.getElementById("reviewFile");
  if (select) select.innerHTML = '<option value="">Choose a saved file</option>' + codeFiles.map(file => `<option value="${file._id}">${escapeHTML(file.path)}</option>`).join("");
}
function openCodeFile(id) {
  activeCodeFile = codeFiles.find(file => String(file._id) === String(id));
  if (!activeCodeFile) return;
  renderCodeFiles();
  document.getElementById("activeFileName").textContent = activeCodeFile.path;
  document.getElementById("editorSaveState").textContent = `Last saved by ${activeCodeFile.updatedBy?.name || "a teammate"}`;
  initializeMonaco();
  const apply = () => {
    if (!monacoEditor) return;
    monacoEditor.setValue(activeCodeFile.content || "");
    monaco.editor.setModelLanguage(monacoEditor.getModel(), editorLanguage(activeCodeFile.path));
  };
  if (monacoReady) apply(); else setTimeout(() => { if (monacoReady) apply(); }, 700);
}
document.getElementById("newCodeFileButton").addEventListener("click", async () => {
  if (!currentProject) return;
  const filePath = prompt("Enter a file name (example: src/app.js)");
  if (!filePath || !filePath.trim()) return;
  try {
    const result = await api(`/api/projects/${currentProject._id}/files`, { method: "POST", body: JSON.stringify({ path: filePath.trim(), content: "" }) });
    codeFiles.push(result.file); activeCodeFile = result.file; renderCodeFiles(); openCodeFile(result.file._id);
    showToast("File created.");
  } catch (error) { showToast(error.message); }
});
document.getElementById("saveCodeButton").addEventListener("click", async () => {
  if (!activeCodeFile || !monacoEditor) return showToast("Choose or create a file first.");
  const state = document.getElementById("editorSaveState"); state.textContent = "Saving…";
  try {
    const result = await api(`/api/files/${activeCodeFile._id}`, { method: "PUT", body: JSON.stringify({ content: monacoEditor.getValue() }) });
    activeCodeFile = result.file;
    codeFiles = codeFiles.map(file => String(file._id) === String(result.file._id) ? result.file : file);
    renderCodeFiles(); state.textContent = "Saved just now"; showToast("File saved to MongoDB.");
  } catch (error) { state.textContent = "Save failed"; showToast(error.message); }
});

async function loadChatMessages() {
  if (!currentProject) return;
  try {
    const result = await api(`/api/projects/${currentProject._id}/messages`);
    const target = document.getElementById("chatMessages"); target.innerHTML = "";
    (result.messages || []).forEach(appendChatMessage);
    if (!result.messages?.length) target.innerHTML = '<div class="empty-state">Start the conversation. Share an update or ask your team a question.</div>';
    target.scrollTop = target.scrollHeight;
  } catch (error) { showToast(error.message); }
}
function appendChatMessage(message) {
  const target = document.getElementById("chatMessages");
  if (!target) return;
  target.querySelector(".empty-state")?.remove();
  if (target.querySelector(`[data-message-id="${message._id}"]`)) return;
  const mine = String(message.user?._id) === String(currentUser?.id);
  const item = document.createElement("article"); item.className = `chat-message ${mine ? "mine" : ""}`; item.dataset.messageId = message._id;
  const head = document.createElement("div"); head.className = "chat-message-head";
  const name = document.createElement("strong"); name.textContent = mine ? "You" : (message.user?.name || "Teammate");
  const time = document.createElement("time"); time.textContent = new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const body = document.createElement("p"); body.textContent = message.text;
  head.append(name, time); item.append(head, body); target.append(item); target.scrollTop = target.scrollHeight;
}
document.getElementById("chatForm").addEventListener("submit", (event) => {
  event.preventDefault(); const input = document.getElementById("chatInput"); const text = input.value.trim();
  if (!text || !currentProject || !socket) return;
  socket.emit("chat:send", { projectId: currentProject._id, text }); input.value = "";
});

async function loadReviews() {
  if (!currentProject) return;
  try {
    const result = await api(`/api/projects/${currentProject._id}/reviews`);
    renderReviews(result.reviews || []);
  } catch (error) { showToast(error.message); }
}
function renderReviews(reviews) {
  const target = document.getElementById("reviewList");
  target.innerHTML = reviews.map(review => `<article class="review-card" data-review="${review._id}"><div class="review-meta"><span>${escapeHTML(review.author?.name || "Developer")}</span><span>${new Date(review.createdAt).toLocaleString()}</span><span class="review-status ${review.status.replaceAll(" ", "-")}">${escapeHTML(review.status)}</span></div><h4>${escapeHTML(review.title)}</h4><p class="muted small">File: ${escapeHTML(review.filePath)}</p>${review.description ? `<p>${escapeHTML(review.description)}</p>` : ""}<pre>${escapeHTML(review.snapshot || "(empty file)")}</pre><div class="review-comments">${(review.comments || []).map(comment => `<div class="review-comment"><strong>${escapeHTML(comment.user?.name || "Teammate")}:</strong> ${escapeHTML(comment.text)}</div>`).join("") || '<span class="muted small">No feedback yet.</span>'}</div><form class="review-comment-form" data-review-comment="${review._id}"><input name="comment" maxlength="1500" placeholder="Add review feedback…" required><button class="button button-outline" type="submit">Comment</button></form><div class="review-actions"><button class="button button-outline" data-review-status="Approved" data-review-id="${review._id}">Approve</button><button class="button button-outline" data-review-status="Changes requested" data-review-id="${review._id}">Request changes</button></div></article>`).join("") || '<div class="empty-state">No review requests yet. Submit a saved file to invite teammate feedback.</div>';
  target.querySelectorAll("[data-review-comment]").forEach(form => form.addEventListener("submit", async event => {
    event.preventDefault(); const input = form.elements.comment;
    try { await api(`/api/reviews/${form.dataset.reviewComment}/comments`, { method: "POST", body: JSON.stringify({ text: input.value.trim() }) }); input.value = ""; await loadReviews(); }
    catch (error) { showToast(error.message); }
  }));
  target.querySelectorAll("[data-review-status]").forEach(button => button.addEventListener("click", async () => {
    const comment = prompt(button.dataset.reviewStatus === "Approved" ? "Optional approval note:" : "What should be changed?") || (button.dataset.reviewStatus === "Approved" ? "Approved." : "Please make the requested changes.");
    try { await api(`/api/reviews/${button.dataset.reviewId}/comments`, { method: "POST", body: JSON.stringify({ text: comment, status: button.dataset.reviewStatus }) }); await loadReviews(); }
    catch (error) { showToast(error.message); }
  }));
}
document.getElementById("reviewForm").addEventListener("submit", async event => {
  event.preventDefault(); if (!currentProject) return;
  try {
    await api(`/api/projects/${currentProject._id}/reviews`, { method: "POST", body: JSON.stringify({ title: document.getElementById("reviewTitle").value.trim(), fileId: document.getElementById("reviewFile").value, filePath: codeFiles.find(file => String(file._id) === document.getElementById("reviewFile").value)?.path || "", description: document.getElementById("reviewDescription").value.trim() }) });
    event.target.reset(); await loadReviews(); showToast("Review request shared with your teammates.");
  } catch (error) { showToast(error.message); }
});

const meetingLinkInput = document.getElementById("meetingLinkInput");
const copyMeetingLinkButton = document.getElementById("copyMeetingLinkButton");
const meetingShareStatus = document.getElementById("meetingShareStatus");
let latestMeetingLink = "";

function openJitsiMeeting(link) {
  window.open(link, "_blank", "noopener,noreferrer");
}

function getJitsiMeetingLink(value) {
  const input = String(value || "").trim();
  if (!input) throw new Error("Enter a meeting link or room name.");

  if (/^https?:\/\//i.test(input)) {
    let parsed;
    try { parsed = new URL(input); } catch { throw new Error("That meeting link is not valid."); }
    if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== "meet.jit.si") {
      throw new Error("For security, only HTTPS Jitsi Meet links from meet.jit.si are accepted.");
    }
    const room = parsed.pathname.split("/").filter(Boolean);
    if (room.length !== 1 || !/^[a-zA-Z0-9_-]{3,128}$/.test(room[0])) {
      throw new Error("The Jitsi meeting link does not contain a valid room name.");
    }
    return `https://meet.jit.si/${room[0]}`;
  }

  const room = input.replace(/^\/+|\/+$/g, "");
  if (!/^[a-zA-Z0-9_-]{3,128}$/.test(room)) {
    throw new Error("Enter a valid room name or a complete https://meet.jit.si/ link.");
  }
  return `https://meet.jit.si/${room}`;
}

document.getElementById("startMeetingButton").addEventListener("click", () => {
  if (!currentProject) return;
  const safeName = `SyncSpace-${String(currentProject._id).replace(/[^a-zA-Z0-9]/g, "")}`;
  const room = `${safeName}-${Math.random().toString(36).slice(2, 8)}`;
  latestMeetingLink = `https://meet.jit.si/${room}`;
  meetingLinkInput.value = latestMeetingLink;
  copyMeetingLinkButton.disabled = false;
  meetingShareStatus.textContent = "New room created. Copy this link and send it to your teammates.";
  openJitsiMeeting(latestMeetingLink);
});

document.getElementById("joinMeetingForm").addEventListener("submit", event => {
  event.preventDefault();
  try {
    const meetingLink = getJitsiMeetingLink(meetingLinkInput.value);
    latestMeetingLink = meetingLink;
    meetingLinkInput.value = meetingLink;
    copyMeetingLinkButton.disabled = false;
    meetingShareStatus.textContent = "Meeting link ready. Copy it to share with your teammates.";
    openJitsiMeeting(meetingLink);
    showToast("Opening the meeting in a new tab.");
  } catch (error) {
    showToast(error.message);
  }
});

meetingLinkInput.addEventListener("input", () => {
  try {
    getJitsiMeetingLink(meetingLinkInput.value);
    copyMeetingLinkButton.disabled = false;
  } catch {
    copyMeetingLinkButton.disabled = true;
  }
});

copyMeetingLinkButton.addEventListener("click", async () => {
  const link = latestMeetingLink || (() => {
    try { return getJitsiMeetingLink(meetingLinkInput.value); } catch { return ""; }
  })();
  if (!link) return showToast("Start a meeting or enter a valid meeting link first.");
  try {
    await navigator.clipboard.writeText(link);
    showToast("Meeting link copied. Share it with your teammates.");
  } catch {
    meetingLinkInput.focus();
    meetingLinkInput.select();
    showToast("Clipboard access is unavailable. Copy the selected meeting link manually.");
  }
});

setAuthMode(false);
start();