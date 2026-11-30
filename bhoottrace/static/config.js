// Where api.js sends Desk_Server requests (design §13.3; Requirement 62.16).
// A classic script, loaded before the modules. "" means same origin: the Scene_Client is
// served by server.py. The Static_Host build (task 17.1, deploy/build_static.sh) writes the
// backend's absolute origin here, e.g. "https://<service>.onrender.com". No secrets here.
window.BHOOTTRACE_API_BASE = "";
