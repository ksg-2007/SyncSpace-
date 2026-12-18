# SyncSpace

**Work Independently. Collaborate Seamlessly.**

A responsive full-stack developer collaboration platform built with HTML, CSS, JavaScript, Node.js, Express, MongoDB and Socket.IO.

## Included in this starter version

- User registration, login and logout
- Personal and team projects
- Add existing SyncSpace users to a team project by email
- Create, assign, update and delete tasks
- Task statuses: To Do, In Progress, Review and Completed
- Priority and due dates
- Real-time task and activity updates through Socket.IO
- Personal task view
- Basic workload overview
- Project progress and overdue task indicators
- Responsive desktop, tablet and mobile layout

## Requirements

- Node.js 20 or newer
- npm
- MongoDB Atlas account (or a local MongoDB server)
- A code editor such as VS Code

## Run locally

1. Extract the project ZIP.
2. Open the `SyncSpace` folder in VS Code.
3. Open a terminal in that folder.
4. Install packages:

   ```bash
   npm install
   ```

5. Copy `.env.example` and rename the copy to `.env`.
6. Replace the `MONGO_URI` value with your MongoDB connection string.
7. Change `SESSION_SECRET` to a long, random secret.
8. Start the server:

   ```bash
   npm start
   ```

9. Open `http://localhost:3000` in your browser.
10. Register two test accounts in separate browsers to test team collaboration. Add the second account to a team project using its email.

## MongoDB Atlas notes

- Create a free database cluster if available on your account.
- Create a database user and password.
- Allow your development IP address in Network Access.
- Copy the Node.js connection string.
- Put the connection string in `.env` as `MONGO_URI`.
- Do not share your database password or commit `.env` to GitHub.

## Deploy to Render

1. Push the project to a GitHub repository.
2. In Render, create a new **Web Service** and connect the repository.
3. Use the following settings:
   - Runtime: Node
   - Build command: `npm install`
   - Start command: `npm start`
4. Add environment variables in Render:
   - `MONGO_URI` = your MongoDB Atlas connection string
   - `SESSION_SECRET` = a strong random secret
   - `NODE_ENV` = `production`
5. Deploy and test registration, login, project creation and live task updates using the public URL.

The server listens on the `PORT` environment variable provided by Render.

## Important implementation notes

- The server uses MongoDB-backed sessions and password hashing with bcrypt.
- Project access is checked on protected project and task routes.
- Socket.IO project rooms are joined only after the server checks project membership.
- Do not use a temporary server filesystem for permanent uploads or project data.
- Free hosting services may sleep when idle. The first request after inactivity can be slower.
- This is an internship MVP, not a security-audited production product. Before real business use, add rate limiting, email verification, password reset, stronger session/CSRF protections, audit logging, automated tests and a formal privacy policy.

## Main folders

```text
SyncSpace/
├── public/
│   ├── index.html
│   ├── style.css
│   └── app.js
├── server.js
├── package.json
├── .env.example
├── .gitignore
└── README.md
```

## Learn the code in this order

1. `public/index.html` — page sections, forms and dialogs
2. `public/style.css` — colours, layout and responsive media queries
3. `public/app.js` — browser events, API calls and page rendering
4. `server.js` — Express routes, authentication, MongoDB models and Socket.IO
5. `.env.example` — configuration values

## Current scope and future improvements

This version includes the core workflow. The following are suitable future enhancements:
- Task editing UI and richer comments
- Project invitations and member removal
- GitHub repository and commit integration
- File attachments using cloud object storage
- Email and browser notifications
- PWA installation and offline read-only support
- Automated tests and CI/CD
- AI-assisted project risk estimates


## Collaboration tools added

The project workspace now includes four additional tools:

- **Browser code editor:** Monaco Editor loads from a CDN. Project files are saved in MongoDB and can be opened by project members. An internet connection is required to load the editor library.
- **Project chat:** messages are saved in MongoDB and delivered live to connected project members through Socket.IO.
- **Code reviews:** a developer can submit a saved file snapshot. Teammates can comment, approve it, or request changes.
- **Online meetings:** the meeting button opens a Jitsi Meet room in a new tab. Jitsi is an external service; participants should only share the room link with intended teammates. Browser microphone/camera permissions apply.

### Notes and current limits

- The editor supports editing and saving project files; it is not a complete VS Code replacement and does not run arbitrary code or provide a terminal.
- Simultaneous editing is not yet conflict-free collaborative editing. If two people edit the same file at once, the last save can overwrite the earlier save. Coordinate edits or refresh before saving.
- Uploaded file attachments, meeting scheduling/recording, role-based reviewer assignment and full Git integration are not included in this version.
- Keep your `.env` file private. Never commit MongoDB credentials or session secrets.
- Use a test project and test accounts first. Back up your existing MongoDB data before deploying an updated version.
