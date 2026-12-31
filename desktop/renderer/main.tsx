import React from "react";
import { createRoot } from "react-dom/client";
import "./base.css";
import "./desktop.css";
import "./accents.css";
import App from "./App";
import "./reading.css";
import "./welcome.css";

createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
